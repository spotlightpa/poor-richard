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

function managePage(token, subs) {
  const baseUrl = process.env.URL || "https://www.spotlightpa.org";
  const action = `${baseUrl}/.netlify/functions/unsubscribe`;
  const cities = citySwitches(subs);

  const rows = subs.length
    ? [...subs]
        .sort((a, b) => {
          const nameA = (a.facilityName || a.facilityId).split(" — ")[0].trim();
          const nameB = (b.facilityName || b.facilityId).split(" — ")[0].trim();
          const startsWithNum = (s) => /^[0-9]/.test(s);
          if (startsWithNum(nameA) && !startsWithNum(nameB)) return 1;
          if (!startsWithNum(nameA) && startsWithNum(nameB)) return -1;
          return nameA.localeCompare(nameB);
        })
        .map(
          (sub) => `
      <label style="display:flex;align-items:flex-start;gap:14px;padding:16px 0;border-bottom:1px solid #e5e7eb;cursor:pointer;">
        <input type="checkbox" name="facilityIds" value="${escapeHTML(sub.facilityId)}" data-city="${escapeHTML(cityOf(sub.facilityAddress).toLowerCase())}" checked
          style="width:16px;height:16px;flex-shrink:0;cursor:pointer;" />
        <span style="font-size:15px;color:#111;line-height:1.4;">${escapeHTML(sub.facilityName || sub.facilityId)}<br/><span style="font-size:13px;color:#6b7280;">${escapeHTML(sub.facilityAddress || "")}</span></span>
      </label>`,
        )
        .join("")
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
      ${subs.length ? `<span style="font-family:Arial,sans-serif;font-size:12px;"><a onclick="document.querySelectorAll('input[type=checkbox]').forEach(c=>c.checked=true);syncCities()" style="color:#009EDB;cursor:pointer;text-decoration:underline;">Select all</a> &nbsp;·&nbsp; <a onclick="document.querySelectorAll('input[type=checkbox]').forEach(c=>c.checked=false);syncCities()" style="color:#009EDB;cursor:pointer;text-decoration:underline;">Deselect all</a></span>` : ""}
    </div>
    <form method="POST" action="${escapeHTML(action)}">
      <input type="hidden" name="token" value="${escapeHTML(token)}" />
      <div class="facility-list">${rows}</div>
      ${subs.length ? `<div class="actions"><button type="submit">Save</button></div>` : ""}
    </form>
  </div>
  <script>
    const facilityBoxes = [...document.querySelectorAll("input[name=facilityIds]")];
    const inCity = (key) => facilityBoxes.filter((b) => b.dataset.city === key);
    function syncCities() {
      document.querySelectorAll("[data-city-switch]").forEach((toggle) => {
        const key = toggle.dataset.citySwitch;
        const boxes = inCity(key);
        const on = boxes.filter((b) => b.checked).length;
        toggle.checked = on > 0;
        const count = document.querySelector('[data-city-count="' + CSS.escape(key) + '"]');
        const noun = boxes.length === 1 ? "facility" : "facilities";
        count.textContent =
          on === 0 ? "Alerts off" :
          on === boxes.length ? boxes.length.toLocaleString() + " " + noun :
          on.toLocaleString() + " of " + boxes.length.toLocaleString() + " facilities";
      });
    }
    document.querySelectorAll("[data-city-switch]").forEach((toggle) => {
      toggle.addEventListener("change", () => {
        inCity(toggle.dataset.citySwitch).forEach((b) => (b.checked = toggle.checked));
        syncCities();
      });
    });
    facilityBoxes.forEach((b) => b.addEventListener("change", syncCities));
  </script>
</body>
</html>`;
}

export const handler = async (event) => {
  const params = event.queryStringParameters || {};
  const facilityId = params.facilityId || "";

  const bodyParams =
    event.httpMethod === "POST" ? new URLSearchParams(event.body || "") : null;
  const token = bodyParams?.get("token") || params.token || "";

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
