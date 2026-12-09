import { createHash } from "node:crypto";
import http from "node:http";

const PORT = Number(process.env.SSLCOMMERZ_STUB_PORT || "4020");
const HOST = "127.0.0.1";

let nextSeq = 1;
/** @type {Map<string, { sessionKey: string; valId: string; tranId: string; totalAmount: string; currency: string; storeId: string; storePasswd: string; successUrl: string; failUrl: string; cancelUrl: string; ipnUrl: string }>} */
const sessionsByKey = new Map();
/** @type {Map<string, { sessionKey: string; valId: string; tranId: string; totalAmount: string; currency: string; storeId: string; storePasswd: string; successUrl: string; failUrl: string; cancelUrl: string; ipnUrl: string }>} */
const sessionsByValId = new Map();

/** @type {{ initMode: string; validateMode: string; delayMs: number }} */
let behavior = { initMode: "normal", validateMode: "normal", delayMs: 9000 };
let initCalls = 0;
let validateCalls = 0;

function jsonResponse(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(payload)),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function htmlResponse(res, statusCode, html) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(html)),
    "Cache-Control": "no-store",
  });
  res.end(html);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const raw = (await readRawBody(req)).trim();
  return raw ? JSON.parse(raw) : {};
}

function signPayload(fields, storePasswd) {
  const verifyKey = Object.keys(fields).join(",");
  const map = new Map(Object.entries(fields));
  map.set(
    "store_passwd",
    createHash("md5").update(storePasswd, "utf8").digest("hex"),
  );
  const canonical = Array.from(map.keys())
    .sort()
    .map((k) => `${k}=${map.get(k) ?? ""}`)
    .join("&");
  const verifySign = createHash("md5").update(canonical, "utf8").digest("hex");
  return {
    ...fields,
    verify_key: verifyKey,
    verify_sign: verifySign,
  };
}

function buildAutoPostInputs(fields) {
  return Object.entries(fields)
    .map(
      ([k, v]) =>
        `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}" />`,
    )
    .join("\n");
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://${HOST}:${String(PORT)}`);
  const pathname = url.pathname;

  try {
    if (method === "GET" && pathname === "/health") {
      jsonResponse(res, 200, { ok: true, service: "sslcommerz-stub" });
      return;
    }

    if (method === "POST" && pathname === "/_stub/reset") {
      sessionsByKey.clear();
      sessionsByValId.clear();
      behavior = { initMode: "normal", validateMode: "normal", delayMs: 9000 };
      initCalls = 0;
      validateCalls = 0;
      nextSeq = 1;
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/_stub/stats") {
      jsonResponse(res, 200, {
        initCalls,
        validateCalls,
        sessionCount: sessionsByKey.size,
      });
      return;
    }

    if (method === "POST" && pathname === "/_stub/behavior") {
      const body = await readJsonBody(req);
      behavior = {
        initMode:
          typeof body.initMode === "string" ? body.initMode : behavior.initMode,
        validateMode:
          typeof body.validateMode === "string"
            ? body.validateMode
            : behavior.validateMode,
        delayMs: typeof body.delayMs === "number" ? body.delayMs : behavior.delayMs,
      };
      jsonResponse(res, 200, { ok: true, behavior });
      return;
    }

    if (method === "POST" && pathname === "/_stub/register-tx") {
      const body = await readJsonBody(req);
      const valId = String(body.valId || `VAL-STUB-${String(nextSeq++)}`);
      const sessionKey = String(body.sessionKey || `SESS-${valId}`);
      const record = {
        sessionKey,
        valId,
        tranId: String(body.tranId || ""),
        totalAmount: String(body.totalAmount || "100.00"),
        currency: String(body.currency || "BDT"),
        storeId: String(body.storeId || "stub_store"),
        storePasswd: String(body.storePasswd || "stub_passwd"),
        successUrl: String(body.successUrl || ""),
        failUrl: String(body.failUrl || ""),
        cancelUrl: String(body.cancelUrl || ""),
        ipnUrl: String(body.ipnUrl || ""),
      };
      sessionsByKey.set(sessionKey, record);
      sessionsByValId.set(valId, record);
      jsonResponse(res, 200, { ok: true, valId, sessionKey });
      return;
    }

    if (method === "POST" && pathname === "/_stub/sign") {
      const body = await readJsonBody(req);
      const storePasswd = String(body.storePasswd || "");
      const fields =
        typeof body.fields === "object" && body.fields !== null
          ? Object.fromEntries(
              Object.entries(body.fields).map(([k, v]) => [k, String(v)]),
            )
          : {};
      jsonResponse(res, 200, signPayload(fields, storePasswd));
      return;
    }

    if (method === "POST" && pathname === "/_stub/send-ipn") {
      const body = await readJsonBody(req);
      const ipnUrl = String(body.ipnUrl || "");
      const storePasswd = String(body.storePasswd || "");
      const tranId = String(body.tranId || "");
      const valId = String(body.valId || "");
      const amount = String(body.amount || "100.00");
      const status = String(body.status || "VALID");
      const signed = signPayload(
        {
          tran_id: tranId,
          val_id: valId,
          amount,
          currency: "BDT",
          status,
        },
        storePasswd,
      );
      const formBody = new URLSearchParams(signed).toString();
      const targetUrl = new URL(ipnUrl);
      const connectHost =
        targetUrl.hostname === "localhost" ||
        targetUrl.hostname.endsWith(".localhost")
          ? "127.0.0.1"
          : targetUrl.hostname;
      const connectPort = Number(targetUrl.port || "3000");

      const ipnResult = await new Promise((resolveIpn, rejectIpn) => {
        const ipnReq = http.request(
          {
            hostname: connectHost,
            port: connectPort,
            path: `${targetUrl.pathname}${targetUrl.search}`,
            method: "POST",
            headers: {
              Host: targetUrl.host,
              "Content-Type": "application/x-www-form-urlencoded",
              "Content-Length": String(Buffer.byteLength(formBody)),
            },
          },
          (ipnRes) => {
            const chunks = [];
            ipnRes.on("data", (chunk) => chunks.push(chunk));
            ipnRes.on("end", () => {
              resolveIpn({
                ipnStatus: ipnRes.statusCode ?? 0,
                ipnBody: Buffer.concat(chunks).toString("utf8"),
              });
            });
          },
        );
        ipnReq.on("error", rejectIpn);
        ipnReq.write(formBody);
        ipnReq.end();
      });

      jsonResponse(res, 200, ipnResult);
      return;
    }

    if (method === "POST" && pathname === "/gwprocess/v4/api.php") {
      initCalls += 1;
      const raw = await readRawBody(req);
      const form = new URLSearchParams(raw);

      if (behavior.initMode === "timeout") {
        await new Promise((r) => setTimeout(r, behavior.delayMs));
        jsonResponse(res, 504, { status: "FAILED", failedreason: "Timeout" });
        return;
      }
      if (behavior.initMode === "5xx") {
        jsonResponse(res, 503, {
          status: "FAILED",
          failedreason: "Upstream error",
        });
        return;
      }
      if (behavior.initMode === "4xx") {
        jsonResponse(res, 400, {
          status: "FAILED",
          failedreason: "Invalid credentials",
        });
        return;
      }

      const seq = nextSeq++;
      const sessionKey = `SESS-STUB-${String(seq)}`;
      const valId = `VAL-STUB-${String(seq)}`;
      const record = {
        sessionKey,
        valId,
        tranId: form.get("tran_id") ?? "",
        totalAmount: form.get("total_amount") ?? "0.00",
        currency: form.get("currency") ?? "BDT",
        storeId: form.get("store_id") ?? "",
        storePasswd: form.get("store_passwd") ?? "",
        successUrl: form.get("success_url") ?? "",
        failUrl: form.get("fail_url") ?? "",
        cancelUrl: form.get("cancel_url") ?? "",
        ipnUrl: form.get("ipn_url") ?? "",
      };
      sessionsByKey.set(sessionKey, record);
      sessionsByValId.set(valId, record);

      jsonResponse(res, 200, {
        status: "SUCCESS",
        sessionkey: sessionKey,
        GatewayPageURL: `http://${HOST}:${String(PORT)}/hosted-pay/${encodeURIComponent(sessionKey)}`,
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/hosted-pay/")) {
      const sessionKey = decodeURIComponent(
        pathname.slice("/hosted-pay/".length),
      );
      const session = sessionsByKey.get(sessionKey);
      if (!session) {
        htmlResponse(res, 404, "<h1>Session Not Found</h1>");
        return;
      }

      const successFields = signPayload(
        {
          tran_id: session.tranId,
          val_id: session.valId,
          amount: session.totalAmount,
          currency: session.currency,
          status: "VALID",
        },
        session.storePasswd,
      );
      const failFields = signPayload(
        {
          tran_id: session.tranId,
          amount: session.totalAmount,
          currency: session.currency,
          status: "FAILED",
        },
        session.storePasswd,
      );
      const cancelFields = signPayload(
        {
          tran_id: session.tranId,
          amount: session.totalAmount,
          currency: session.currency,
          status: "CANCELLED",
        },
        session.storePasswd,
      );

      const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>SSLCommerz Sandbox Stub</title></head>
  <body style="font-family:system-ui,sans-serif;padding:2rem;">
    <h1 data-testid="sslcommerz-stub-title">SSLCommerz Hosted Payment Stub</h1>
    <p>Tran ID: <strong data-testid="sslcommerz-stub-tran-id">${escapeHtml(session.tranId)}</strong></p>
    <p>Amount: <strong data-testid="sslcommerz-stub-amount">${escapeHtml(session.totalAmount)} ${escapeHtml(session.currency)}</strong></p>
    <div style="display:flex;gap:1rem;margin-top:1rem;">
      <form method="POST" action="${escapeHtml(session.successUrl)}">
        ${buildAutoPostInputs(successFields)}
        <button type="submit" data-testid="sslcommerz-pay-success">Pay Success</button>
      </form>
      <form method="POST" action="${escapeHtml(session.failUrl)}">
        ${buildAutoPostInputs(failFields)}
        <button type="submit" data-testid="sslcommerz-pay-fail">Pay Fail</button>
      </form>
      <form method="POST" action="${escapeHtml(session.cancelUrl)}">
        ${buildAutoPostInputs(cancelFields)}
        <button type="submit" data-testid="sslcommerz-pay-cancel">Cancel Payment</button>
      </form>
    </div>
  </body>
</html>`;
      htmlResponse(res, 200, html);
      return;
    }

    if (
      method === "GET" &&
      pathname === "/validator/api/validationserverAPI.php"
    ) {
      validateCalls += 1;

      if (behavior.validateMode === "5xx") {
        jsonResponse(res, 503, { status: "ERROR", message: "Transient 503" });
        return;
      }

      const valId = url.searchParams.get("val_id") ?? "";
      const session = sessionsByValId.get(valId);

      if (behavior.validateMode === "invalid" || !session) {
        jsonResponse(res, 200, {
          status: "INVALID_TRANSACTION",
          tran_id: session?.tranId ?? "",
          val_id: valId,
          amount: session?.totalAmount ?? "0.00",
          currency: "BDT",
        });
        return;
      }

      if (behavior.validateMode === "mismatch") {
        jsonResponse(res, 200, {
          status: "VALID",
          tran_id: session.tranId,
          val_id: valId,
          amount: "1.00",
          currency: "BDT",
        });
        return;
      }

      jsonResponse(res, 200, {
        status: "VALID",
        tran_id: session.tranId,
        val_id: valId,
        amount: session.totalAmount,
        currency: session.currency,
        bank_tran_id: `BANK-${valId}`,
        card_type: "BKASH-BKash",
      });
      return;
    }

    jsonResponse(res, 404, { error: "Not Found" });
  } catch (err) {
    console.error("sslcommerz-stub error:", err);
    jsonResponse(res, 500, { error: "Internal stub error" });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    `SSLCommerz stub listening on http://${HOST}:${String(PORT)}\n`,
  );
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => {
      process.exit(0);
    });
  });
}
