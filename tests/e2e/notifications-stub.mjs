import http from "node:http";

const PORT = Number(process.env.NOTIFICATIONS_STUB_PORT || "4030");
const HOST = "127.0.0.1";

/** @type {Array<{ receivedAt: string; body: Record<string, unknown> }>} */
let smsMessages = [];
/** @type {Array<{ receivedAt: string; idempotencyKey: string; body: Record<string, unknown> }>} */
let emailMessages = [];

function jsonResponse(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(payload)),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://${HOST}:${String(PORT)}`);
  const pathname = url.pathname;

  try {
    if (method === "GET" && pathname === "/health") {
      jsonResponse(res, 200, { ok: true, service: "notifications-stub" });
      return;
    }

    if (method === "POST" && pathname === "/_test/reset") {
      smsMessages = [];
      emailMessages = [];
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/_test/messages") {
      jsonResponse(res, 200, {
        sms: smsMessages,
        email: emailMessages,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/v3/send-sms") {
      const raw = (await readRawBody(req)).trim();
      const body = raw ? JSON.parse(raw) : {};
      const csmsId = typeof body.csms_id === "string" ? body.csms_id : "";
      const msisdn = typeof body.msisdn === "string" ? body.msisdn : "";
      const sms = typeof body.sms === "string" ? body.sms : "";
      const apiToken = typeof body.api_token === "string" ? body.api_token : "";
      const sid = typeof body.sid === "string" ? body.sid : "";

      if (
        !apiToken ||
        !sid ||
        !/^[A-Za-z0-9]{1,20}$/.test(csmsId) ||
        !/^8801[3-9][0-9]{8}$/.test(msisdn) ||
        sms.length === 0 ||
        sms.length > 160
      ) {
        jsonResponse(res, 400, {
          status: "FAILED",
          status_code: 4005,
          error_message: "Invalid SMS payload",
        });
        return;
      }

      smsMessages.push({
        receivedAt: new Date().toISOString(),
        body,
      });

      jsonResponse(res, 200, {
        status: "SUCCESS",
        status_code: 200,
        error_message: "",
        smsinfo: [
          {
            reference_id: `stub-sms-${String(smsMessages.length)}`,
            sms_status: "SUCCESS",
          },
        ],
      });
      return;
    }

    if (method === "POST" && pathname === "/emails") {
      const raw = (await readRawBody(req)).trim();
      const body = raw ? JSON.parse(raw) : {};
      const auth =
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : "";
      const idempotencyKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"]
          : "";

      if (!auth.startsWith("Bearer ") || !idempotencyKey) {
        jsonResponse(res, 400, { message: "Missing Bearer auth or Idempotency-Key" });
        return;
      }

      emailMessages.push({
        receivedAt: new Date().toISOString(),
        idempotencyKey,
        body,
      });

      jsonResponse(res, 200, {
        id: `stub-email-${String(emailMessages.length)}`,
      });
      return;
    }

    jsonResponse(res, 404, { error: "Not found" });
  } catch (err) {
    console.error("notifications-stub error:", err);
    jsonResponse(res, 500, { error: "Internal stub error" });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    `Notifications stub listening on http://${HOST}:${String(PORT)}\n`,
  );
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => {
      process.exit(0);
    });
  });
}
