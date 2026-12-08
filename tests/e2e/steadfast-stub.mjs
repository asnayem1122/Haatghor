import http from "node:http";

const PORT = Number(process.env.STEADFAST_STUB_PORT || "4010");
const HOST = "127.0.0.1";

let nextConsignmentId = 100001;
/** @type {Map<string, { consignment_id: number; invoice: string; tracking_code: string; status: string; cod_amount: number }>} */
const parcelsByInvoice = new Map();
/** @type {Map<string, { consignment_id: number; invoice: string; tracking_code: string; status: string; cod_amount: number }>} */
const parcelsByCid = new Map();
/** @type {Map<string, number>} */
const createCallsByInvoice = new Map();
/** @type {Map<string, { mode: string; delayMs?: number }>} */
const behaviorByInvoice = new Map();
/** @type {{ mode: string; delayMs?: number }} */
let defaultBehavior = { mode: "normal" };

function jsonResponse(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(payload)),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function makeParcel(body) {
  const invoice = String(body.invoice ?? "");
  const existing = parcelsByInvoice.get(invoice);
  if (existing) {
    return existing;
  }
  const cid = nextConsignmentId++;
  const slugSuffix = invoice.slice(-6).replace(/[^A-Z0-9]/gi, "") || "PARCEL";
  const parcel = {
    consignment_id: cid,
    invoice,
    tracking_code: `SF-${String(cid)}-${slugSuffix}`,
    status: "in_review",
    cod_amount: Number(body.cod_amount ?? 0),
  };
  parcelsByInvoice.set(invoice, parcel);
  parcelsByCid.set(String(cid), parcel);
  return parcel;
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://${HOST}:${String(PORT)}`);
  const pathname = url.pathname;

  try {
    if (method === "GET" && pathname === "/health") {
      jsonResponse(res, 200, { ok: true, service: "steadfast-stub" });
      return;
    }

    if (method === "POST" && pathname === "/_test/reset") {
      parcelsByInvoice.clear();
      parcelsByCid.clear();
      createCallsByInvoice.clear();
      behaviorByInvoice.clear();
      defaultBehavior = { mode: "normal" };
      nextConsignmentId = 100001;
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/_test/stats") {
      jsonResponse(res, 200, {
        createCallsByInvoice: Object.fromEntries(createCallsByInvoice.entries()),
        parcelCount: parcelsByInvoice.size,
      });
      return;
    }

    if (method === "POST" && pathname === "/_test/behavior") {
      const body = await readJsonBody(req);
      const mode = typeof body.mode === "string" ? body.mode : "normal";
      const delayMs =
        typeof body.delayMs === "number" ? body.delayMs : undefined;
      const invoice = typeof body.invoice === "string" ? body.invoice : null;
      if (invoice) {
        if (mode === "normal") {
          behaviorByInvoice.delete(invoice);
        } else {
          behaviorByInvoice.set(invoice, { mode, delayMs });
        }
      } else {
        defaultBehavior = { mode, delayMs };
      }
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/_test/status") {
      const body = await readJsonBody(req);
      const status = typeof body.status === "string" ? body.status : null;
      const invoice = typeof body.invoice === "string" ? body.invoice : null;
      const cid =
        body.consignmentId !== undefined ? String(body.consignmentId) : null;
      const target =
        (invoice ? parcelsByInvoice.get(invoice) : undefined) ??
        (cid ? parcelsByCid.get(cid) : undefined);
      if (!target || !status) {
        jsonResponse(res, 404, { ok: false });
        return;
      }
      target.status = status;
      jsonResponse(res, 200, { ok: true, parcel: target });
      return;
    }

    if (method === "POST" && pathname === "/api/v1/create_order") {
      const apiKey = req.headers["api-key"];
      const secretKey = req.headers["secret-key"];
      if (!apiKey || !secretKey) {
        jsonResponse(res, 401, { status: 401, message: "Invalid credentials" });
        return;
      }

      const body = await readJsonBody(req);
      const invoice = typeof body.invoice === "string" ? body.invoice : "";
      if (!invoice) {
        jsonResponse(res, 400, { status: 400, message: "Missing invoice" });
        return;
      }

      createCallsByInvoice.set(
        invoice,
        (createCallsByInvoice.get(invoice) ?? 0) + 1,
      );

      const behavior = behaviorByInvoice.get(invoice) ?? defaultBehavior;
      if (behavior.mode !== "normal" && behaviorByInvoice.has(invoice)) {
        behaviorByInvoice.delete(invoice);
      }

      if (behavior.mode === "timeout") {
        await new Promise((r) => setTimeout(r, behavior.delayMs ?? 9000));
        jsonResponse(res, 504, { status: 504, message: "Gateway timeout" });
        return;
      }

      if (behavior.mode === "5xx") {
        jsonResponse(res, 503, { status: 503, message: "Steadfast error" });
        return;
      }

      if (behavior.mode === "4xx") {
        jsonResponse(res, 400, {
          status: 400,
          message: "Invalid recipient details",
        });
        return;
      }

      if (behavior.mode === "create_then_fail_http") {
        makeParcel(body);
        jsonResponse(res, 503, {
          status: 503,
          message: "Upstream response dropped after creation",
        });
        return;
      }

      const parcel = makeParcel(body);
      jsonResponse(res, 200, {
        status: 200,
        message: "Consignment has been created successfully.",
        consignment: {
          consignment_id: parcel.consignment_id,
          invoice: parcel.invoice,
          tracking_code: parcel.tracking_code,
          recipient_name: body.recipient_name,
          recipient_phone: body.recipient_phone,
          recipient_address: body.recipient_address,
          cod_amount: parcel.cod_amount,
          status: parcel.status,
        },
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/v1/status_by_invoice/")) {
      const apiKey = req.headers["api-key"];
      const secretKey = req.headers["secret-key"];
      if (!apiKey || !secretKey) {
        jsonResponse(res, 401, { status: 401, message: "Invalid credentials" });
        return;
      }
      const invoice = decodeURIComponent(
        pathname.slice("/api/v1/status_by_invoice/".length),
      );
      const parcel = parcelsByInvoice.get(invoice);
      if (!parcel) {
        jsonResponse(res, 404, { status: 404, message: "Consignment not found" });
        return;
      }
      jsonResponse(res, 200, {
        status: 200,
        delivery_status: parcel.status,
        consignment: {
          consignment_id: parcel.consignment_id,
          tracking_code: parcel.tracking_code,
          status: parcel.status,
        },
      });
      return;
    }

    if (method === "GET" && pathname.startsWith("/api/v1/status_by_cid/")) {
      const apiKey = req.headers["api-key"];
      const secretKey = req.headers["secret-key"];
      if (!apiKey || !secretKey) {
        jsonResponse(res, 401, { status: 401, message: "Invalid credentials" });
        return;
      }
      const cid = decodeURIComponent(
        pathname.slice("/api/v1/status_by_cid/".length),
      );
      const parcel = parcelsByCid.get(cid);
      if (!parcel) {
        jsonResponse(res, 404, { status: 404, message: "Consignment not found" });
        return;
      }
      jsonResponse(res, 200, {
        status: 200,
        delivery_status: parcel.status,
        consignment: {
          consignment_id: parcel.consignment_id,
          tracking_code: parcel.tracking_code,
          status: parcel.status,
        },
      });
      return;
    }

    jsonResponse(res, 404, { status: 404, message: "Not Found" });
  } catch (err) {
    console.error("steadfast-stub error:", err);
    jsonResponse(res, 500, { status: 500, message: "Internal stub error" });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    `Steadfast stub listening on http://${HOST}:${String(PORT)}\n`,
  );
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => {
      process.exit(0);
    });
  });
}
