import { createHmac } from "crypto";
import { getContactIdByEmail, removeFromList } from "./ac-helpers.js";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  DeleteCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({
  region: process.env.INSPECTIONS_AWS_REGION,
  credentials: {
    accessKeyId: process.env.INSPECTIONS_AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.INSPECTIONS_AWS_SECRET_ACCESS_KEY,
  },
});

const db = DynamoDBDocumentClient.from(client);

function verifyToken(token) {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = createHmac("sha256", process.env.UNSUBSCRIBE_SECRET)
    .update(encoded)
    .digest("base64url");
  if (sig !== expected) return null;
  try {
    const value = Buffer.from(encoded, "base64url").toString("utf8");
    const isPhone =
      /^\+?[0-9]{10,15}$/.test(value.replace(/\D/g, "")) &&
      !value.includes("@");
    return { value, isPhone };
  } catch {
    return null;
  }
}

function escapeHTML(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function successPage(message) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Unsubscribed — Spotlight PA</title>
  <style>
    body { font-family: Georgia, serif; background: #f9fafb; margin: 0; padding: 40px 16px; color: #111; }
    .card { background: white; max-width: 520px; margin: 0 auto; border-radius: 8px; padding: 48px 40px 40px; box-shadow: 0 2px 12px rgba(0,0,0,0.10); border-top: 4px solid #009EDB; }
    h1 { font-size: 24px; margin: 0 0 12px; }
    p { font-size: 16px; line-height: 1.6; color: #374151; margin: 0 0 16px; }
    a { color: #009EDB; }
    .check { display: flex; justify-content: center; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="check">
      <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24" fill="#1b998b">
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5l-4-4 1.41-1.41L10 13.67l6.59-6.59L18 8.5l-8 8z"/>
      </svg>
    </div>
    <h1>${escapeHTML(message)}</h1>
    <p>Your subscription preferences have been updated.</p>
    <p>
      <a href="https://www.spotlightpa.org/restaurant-inspections" style="display:inline-block;background-color:#009EDB;color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;text-decoration:none;padding:12px 24px;border-radius:6px;">← Back to Restaurant Safety Tracker</a>
    </p>
    <p style="font-size:14px;color:#9ca3af;">
      Questions? Contact <a href="mailto:info@spotlightpa.org">info@spotlightpa.org</a>.
    </p>
  </div>
</body>
</html>`;
}

function cityOf(address) {
  const parts = String(address || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length >= 3) return parts[1];
  if (parts.length === 2 && !/^[A-Z]{2}(\s|$)/.test(parts[1])) return parts[1];
  return "";
}

function citySwitches(subs) {
  const cities = new Map();
  for (const sub of subs) {
    const city = cityOf(sub.facilityAddress);
    if (!city) continue;
    const key = city.toLowerCase();
    if (!cities.has(key)) cities.set(key, { city, count: 0 });
    cities.get(key).count++;
  }
  if (subs.length < 2 || !cities.size) return "";
  const rows = [...cities.entries()]
    .sort(([, a], [, b]) => a.city.localeCompare(b.city))
    .map(
      ([key, { city, count }]) => `
      <label class="city-row">
        <span>
          <span class="city-name">${escapeHTML(city)}</span>
          <span class="city-count" data-city-count="${escapeHTML(key)}">${count.toLocaleString()} ${count === 1 ? "facility" : "facilities"}</span>
        </span>
        <input type="checkbox" role="switch" class="switch" data-city-switch="${escapeHTML(key)}" checked aria-label="Alerts in ${escapeHTML(city)}" />
      </label>`,
    )
    .join("");
  return `
    <div class="cities">
      <div class="list-head"><span>${cities.size.toLocaleString()} ${cities.size === 1 ? "City" : "Cities"}</span></div>
      ${rows}
    </div>`;
}

function byFacilityName(a, b) {
  const nameA = (a.facilityName || a.facilityId).split(" — ")[0].trim();
  const nameB = (b.facilityName || b.facilityId).split(" — ")[0].trim();
  const startsWithNum = (s) => /^[0-9]/.test(s);
  if (startsWithNum(nameA) && !startsWithNum(nameB)) return 1;
  if (!startsWithNum(nameA) && startsWithNum(nameB)) return -1;
  return nameA.localeCompare(nameB);
}

function groupByCity(subs) {
  const groups = new Map();
  for (const sub of subs) {
    const city = cityOf(sub.facilityAddress);
    const key = city.toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, city, subs: [] });
    groups.get(key).subs.push(sub);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, subs: group.subs.sort(byFacilityName) }))
    .sort((a, b) => {
      if (!a.city) return 1;
      if (!b.city) return -1;
      return a.city.localeCompare(b.city);
    });
}

function facilityRow(sub, key) {
  const address = sub.facilityAddress || "";
  const line = key ? address.split(",")[0].trim() : address;
  const search =
    `${sub.facilityName || sub.facilityId} ${address}`.toLowerCase();
  return `
      <label class="facility-row" data-facility-row data-search="${escapeHTML(search)}">
        <input type="checkbox" name="facilityIds" value="${escapeHTML(sub.facilityId)}" data-city="${escapeHTML(key)}" checked />
        <span class="facility-name">${escapeHTML(sub.facilityName || sub.facilityId)}${line ? `<span class="facility-address">${escapeHTML(line)}</span>` : ""}</span>
      </label>`;
}

function facilityGroup(group, showHead) {
  const count = group.subs.length.toLocaleString();
  const head = showHead
    ? `<div class="group-head"><span>${escapeHTML(group.city || "Other locations")}</span><span data-group-count>${count}</span></div>`
    : "";
  return `
    <div data-facility-group="${escapeHTML(group.key)}">
      ${head}${group.subs.map((sub) => facilityRow(sub, group.key)).join("")}
    </div>`;
}

function confirmOnePage(token, facilityId) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex" />
  <title>Unsubscribing — Spotlight PA</title>
  <style>
    body { font-family: Georgia, serif; background: #f9fafb; margin: 0; padding: 40px 16px; color: #111; }
    .card { background: white; max-width: 520px; margin: 0 auto; border-radius: 8px; padding: 48px 40px 40px; box-shadow: 0 2px 12px rgba(0,0,0,0.10); border-top: 4px solid #009EDB; }
    h1 { font-size: 24px; margin: 0 0 12px; }
    p { font-size: 16px; line-height: 1.6; color: #374151; margin: 0 0 16px; }
    button { background: #009EDB; color: #fff; border: none; border-radius: 6px; padding: 12px 24px; font-family: Arial, sans-serif; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Unsubscribing…</h1>
    <form method="POST" action="/.netlify/functions/unsubscribe">
      <input type="hidden" name="token" value="${escapeHTML(token)}" />
      <input type="hidden" name="facilityId" value="${escapeHTML(facilityId)}" />
      <p>If nothing happens in a few seconds, tap the button below.</p>
      <button type="submit">Unsubscribe</button>
    </form>
  </div>
  <script>document.forms[0].submit();</script>
</body>
</html>`;
}

function managePage(token, subs) {
  const baseUrl = process.env.URL || "https://www.spotlightpa.org";
  const action = `${baseUrl}/.netlify/functions/unsubscribe`;
  const cities = citySwitches(subs);

  const groups = groupByCity(subs);
  const showHeads = groups.length > 1 || !!groups[0]?.city;
  const rows = subs.length
    ? groups.map((group) => facilityGroup(group, showHeads)).join("")
    : `<p style="color:#6b7280;font-size:15px;">You have no active subscriptions.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Manage Alerts — Spotlight PA</title>
  <style>
    body { font-family: Georgia, serif; background: #f9fafb; margin: 0; padding: 40px 16px; color: #111; }
    .card { background: white; max-width: 520px; margin: 0 auto; border-radius: 8px; padding: 40px; box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
    h1 { font-size: 28px; margin: 0 0 8px; font-family: Georgia, serif; }
    .sub { font-size: 15px; color: #6b7280; margin: 0 0 28px; line-height: 1.5; }
    .facility-list { margin: 0 0 24px; }
    .actions { display: flex; gap: 12px; flex-wrap: wrap; }
    button[type="submit"] {
      background: #cc0000; background-image: linear-gradient(to right,#e11d48,#cc0000);
      color: white; border: none; border-radius: 6px;
      padding: 12px 28px; font-size: 15px; font-family: inherit; cursor: pointer;
      font-weight: 700; letter-spacing: 0.03em;
    }
    button[type="submit"]:hover { background: #b91c1c; background-image: none; }
    .select-links { font-size: 13px; margin-bottom: 16px; }
    .select-links a { color: #009EDB; cursor: pointer; text-decoration: underline; margin-right: 12px; }
    .list-head { margin: 0 0 4px; padding-bottom: 12px; border-bottom: 2px solid #111; font-family: Arial, sans-serif; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .cities { margin: 0 0 32px; }
    .city-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; border-bottom: 1px solid #e5e7eb; cursor: pointer; font-family: Arial, sans-serif; }
    .city-name { display: block; font-size: 15px; font-weight: 700; color: #111; }
    .city-count { display: block; margin-top: 3px; font-size: 13px; color: #6b7280; }
    .switch { appearance: none; -webkit-appearance: none; position: relative; flex-shrink: 0; width: 44px; height: 26px; margin: 0; border-radius: 999px; background: #d1d5db; cursor: pointer; transition: background 0.15s; }
    .switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,0.3); transition: transform 0.15s; }
    .switch:checked { background: #1b998b; }
    .switch:checked::after { transform: translateX(18px); }
    .group-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 0 6px; font-family: Arial, sans-serif; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; border-bottom: 1px solid #e5e7eb; }
    .facility-row { display: flex; align-items: flex-start; gap: 14px; padding: 16px 0; border-bottom: 1px solid #e5e7eb; cursor: pointer; }
    .facility-row input { width: 16px; height: 16px; margin: 2px 0 0; flex-shrink: 0; cursor: pointer; }
    .facility-name { font-size: 15px; color: #111; line-height: 1.4; }
    .facility-address { display: block; font-size: 13px; color: #6b7280; }
    .search { position: relative; margin: 12px 0 4px; }
    .search input { display: block; box-sizing: border-box; width: 100%; padding: 10px 40px 10px 12px; border: 1px solid #d1d5db; border-radius: 6px; font-family: Arial, sans-serif; font-size: 16px; -webkit-appearance: none; appearance: none; }
    .search input::-webkit-search-cancel-button { -webkit-appearance: none; }
    .search input:focus { outline: 2px solid #009EDB; outline-offset: 0; border-color: #009EDB; }
    .search svg { position: absolute; top: 50%; right: 14px; transform: translateY(-50%); pointer-events: none; }
    .no-match { padding: 16px 0; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; }
    [hidden] { display: none !important; }
    .switch:focus-visible { outline: 2px solid #009EDB; outline-offset: 2px; }
  </style>
</head>
<body>
  <div class="card">
    <a href="https://www.spotlightpa.org/restaurant-inspections" style="display:inline-flex;align-items:center;gap:6px;color:#6b7280;font-family:Arial,sans-serif;font-size:12px;font-weight:700;text-decoration:none;margin:0 0 28px;letter-spacing:0.05em;text-transform:uppercase;">← Back to Restaurant Safety Tracker</a>
    <h1>Manage your alerts</h1>
    <p class="sub">${cities ? "Turn off a city to stop all of its alerts, or uncheck" : "Uncheck"} any facilities you no longer want to receive alerts for, then click Save.</p>
    ${cities}

    <div style="display:flex;align-items:center;justify-content:space-between;margin:0 0 4px;padding-bottom:12px;border-bottom:2px solid #111;">
      <span style="font-family:Arial,sans-serif;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#111;">${subs.length.toLocaleString()} ${subs.length === 1 ? "Facility" : "Facilities"}</span>
      ${subs.length ? `<span style="font-family:Arial,sans-serif;font-size:12px;"><a onclick="setShown(true)" style="color:#009EDB;cursor:pointer;text-decoration:underline;">Select all</a> &nbsp;·&nbsp; <a onclick="setShown(false)" style="color:#009EDB;cursor:pointer;text-decoration:underline;">Deselect all</a></span>` : ""}
    </div>
    ${
      subs.length > 5
        ? `<div class="search"><input type="search" data-facility-search placeholder="Search by name or address" aria-label="Search facilities" autocomplete="off" /><svg aria-hidden="true" viewBox="0 0 512 512" width="16" height="16"><path fill="#6b7280" d="M416 208c0 45.9-14.9 88.3-40 122.7L502.6 457.4c12.5 12.5 12.5 32.8 0 45.3s-32.8 12.5-45.3 0L330.7 376c-34.4 25.2-76.8 40-122.7 40C93.1 416 0 322.9 0 208S93.1 0 208 0S416 93.1 416 208zM208 352a144 144 0 1 0 0-288 144 144 0 1 0 0 288z"/></svg></div>`
        : ""
    }
    <form method="POST" action="${escapeHTML(action)}">
      <input type="hidden" name="token" value="${escapeHTML(token)}" />
      <div class="facility-list">${rows}<p class="no-match" data-no-match hidden>No facilities match your search.</p></div>
      ${subs.length ? `<div class="actions"><button type="submit">Save</button></div>` : ""}
    </form>
  </div>
  <script>
    const facilityBoxes = [...document.querySelectorAll("input[name=facilityIds]")];
    const inCity = (key) => facilityBoxes.filter((b) => b.dataset.city === key);
    const noun = (n) => (n === 1 ? "facility" : "facilities");
    function syncCities() {
      document.querySelectorAll("[data-city-switch]").forEach((toggle) => {
        const key = toggle.dataset.citySwitch;
        const boxes = inCity(key);
        const on = boxes.filter((b) => b.checked).length;
        toggle.checked = on > 0;
        const count = document.querySelector('[data-city-count="' + CSS.escape(key) + '"]');
        count.textContent =
          on === 0 ? "Alerts off" :
          on === boxes.length ? boxes.length.toLocaleString() + " " + noun(boxes.length) :
          on.toLocaleString() + " of " + boxes.length.toLocaleString() + " facilities";
      });
      document.querySelectorAll("[data-facility-group]").forEach((group) => {
        const count = group.querySelector("[data-group-count]");
        if (!count) return;
        const boxes = inCity(group.dataset.facilityGroup);
        const on = boxes.filter((b) => b.checked).length;
        count.textContent =
          on === boxes.length ? boxes.length.toLocaleString() : on.toLocaleString() + " of " + boxes.length.toLocaleString();
      });
    }
    document.querySelectorAll("[data-city-switch]").forEach((toggle) => {
      toggle.addEventListener("change", () => {
        inCity(toggle.dataset.citySwitch).forEach((b) => (b.checked = toggle.checked));
        syncCities();
      });
    });
    facilityBoxes.forEach((b) => b.addEventListener("change", syncCities));
    const isShown = (b) => !b.closest("[data-facility-row]").hidden;
    function setShown(checked) {
      facilityBoxes.filter(isShown).forEach((b) => (b.checked = checked));
      syncCities();
    }
    const search = document.querySelector("[data-facility-search]");
    search?.addEventListener("input", () => {
      const terms = search.value.toLowerCase().trim().split(/\\s+/).filter(Boolean);
      let shown = 0;
      document.querySelectorAll("[data-facility-group]").forEach((group) => {
        let groupShown = 0;
        group.querySelectorAll("[data-facility-row]").forEach((row) => {
          row.hidden = !terms.every((t) => row.dataset.search.includes(t));
          if (!row.hidden) groupShown++;
        });
        group.hidden = groupShown === 0;
        shown += groupShown;
      });
      document.querySelector("[data-no-match]").hidden = shown > 0;
    });
  </script>
</body>
</html>`;
}

export const handler = async (event) => {
  const params = event.queryStringParameters || {};

  const bodyParams =
    event.httpMethod === "POST" ? new URLSearchParams(event.body || "") : null;
  const token = bodyParams?.get("token") || params.token || "";
  const facilityId = bodyParams?.get("facilityId") || params.facilityId || "";

  const verified = verifyToken(token);
  if (!verified) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "text/html" },
      body: `<p style="font-family:sans-serif;padding:40px;">This unsubscribe link is invalid or has expired. Please use the link from your original confirmation email or text message.</p>`,
    };
  }

  const { value: identifier, isPhone } = verified;
  const indexName = isPhone ? "phone-index" : "email-index";
  const indexKey = isPhone ? "phone" : "email";
  const skPrefix = isPhone
    ? `SUB#PHONE#${identifier.replace(/\D/g, "")}`
    : `SUB#${identifier}`;

  if (event.httpMethod === "GET" && facilityId) {
    return {
      statusCode: 200,
      headers: { "Content-Type": "text/html" },
      body: confirmOnePage(token, facilityId),
    };
  }

  if (event.httpMethod === "POST" && facilityId) {
    try {
      await Promise.allSettled([
        db.send(
          new DeleteCommand({
            TableName: process.env.SUBSCRIPTIONS_TABLE,
            Key: { pk: `FACILITY#${facilityId}`, sk: skPrefix },
          }),
        ),
        ...(!isPhone
          ? [
              db.send(
                new DeleteCommand({
                  TableName: process.env.SUBSCRIPTIONS_TABLE,
                  Key: {
                    pk: `FACILITY#${facilityId}`,
                    sk: `EMAIL#${identifier}`,
                  },
                }),
              ),
            ]
          : []),
      ]);
      if (!isPhone) {
        try {
          const remaining = await db.send(
            new QueryCommand({
              TableName: process.env.SUBSCRIPTIONS_TABLE,
              IndexName: "email-index",
              KeyConditionExpression: "email = :val",
              ExpressionAttributeValues: { ":val": identifier },
            }),
          );
          if ((remaining.Items || []).length === 0) {
            const contactId = await getContactIdByEmail(identifier);
            if (contactId) await removeFromList(contactId);
          }
        } catch (acErr) {
          // eslint-disable-next-line no-console
          console.error("AC sync error on single unsubscribe:", acErr);
        }
      }

      return {
        statusCode: 200,
        headers: { "Content-Type": "text/html" },
        body: successPage("You've been unsubscribed."),
      };
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Unsubscribe error:", err);
      return {
        statusCode: 500,
        headers: { "Content-Type": "text/html" },
        body: `<p style="font-family:sans-serif;padding:40px;">Something went wrong. Please try again or contact info@spotlightpa.org.</p>`,
      };
    }
  }

  if (event.httpMethod === "GET") {
    try {
      const result = await db.send(
        new QueryCommand({
          TableName: process.env.SUBSCRIPTIONS_TABLE,
          IndexName: indexName,
          KeyConditionExpression: `${indexKey} = :val`,
          ExpressionAttributeValues: { ":val": identifier },
        }),
      );
      const subs = result.Items || [];
      return {
        statusCode: 200,
        headers: { "Content-Type": "text/html" },
        body: managePage(token, subs),
      };
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Manage page error:", err);
      return {
        statusCode: 500,
        headers: { "Content-Type": "text/html" },
        body: `<p style="font-family:sans-serif;padding:40px;">Something went wrong loading your subscriptions. Please try again.</p>`,
      };
    }
  }

  if (event.httpMethod === "POST") {
    try {
      const body = new URLSearchParams(event.body || "");
      const selectedIds = body.getAll("facilityIds");

      const result = await db.send(
        new QueryCommand({
          TableName: process.env.SUBSCRIPTIONS_TABLE,
          IndexName: indexName,
          KeyConditionExpression: `${indexKey} = :val`,
          ExpressionAttributeValues: { ":val": identifier },
        }),
      );
      const allSubs = result.Items || [];
      const toDelete = allSubs.filter(
        (sub) => !selectedIds.includes(sub.facilityId),
      );

      await Promise.all(
        toDelete.flatMap((sub) => [
          db.send(
            new DeleteCommand({
              TableName: process.env.SUBSCRIPTIONS_TABLE,
              Key: { pk: `FACILITY#${sub.facilityId}`, sk: skPrefix },
            }),
          ),
          ...(!isPhone
            ? [
                db.send(
                  new DeleteCommand({
                    TableName: process.env.SUBSCRIPTIONS_TABLE,
                    Key: {
                      pk: `FACILITY#${sub.facilityId}`,
                      sk: `EMAIL#${identifier}`,
                    },
                  }),
                ),
              ]
            : []),
        ]),
      );

      const removedCount = toDelete.length;

      if (!isPhone && removedCount > 0 && selectedIds.length === 0) {
        try {
          const contactId = await getContactIdByEmail(identifier);
          if (contactId) await removeFromList(contactId);
        } catch (acErr) {
          // eslint-disable-next-line no-console
          console.error("AC sync error on unsubscribe:", acErr);
        }
      }

      const message =
        removedCount > 0
          ? `Done — ${removedCount.toLocaleString()} subscription${removedCount !== 1 ? "s" : ""} removed.`
          : "Your preferences are saved.";

      return {
        statusCode: 200,
        headers: { "Content-Type": "text/html" },
        body: successPage(message),
      };
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Save preferences error:", err);
      return {
        statusCode: 500,
        headers: { "Content-Type": "text/html" },
        body: `<p style="font-family:sans-serif;padding:40px;">Something went wrong saving your preferences. Please try again.</p>`,
      };
    }
  }

  return { statusCode: 405, body: "Method Not Allowed" };
};
