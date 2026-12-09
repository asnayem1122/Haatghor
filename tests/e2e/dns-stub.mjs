import dgram from "node:dgram";
import http from "node:http";

const DNS_PORT = Number(process.env.DNS_STUB_PORT || "5354");
const HTTP_PORT = Number(process.env.DNS_STUB_HTTP_PORT || "4021");
const HOST = "127.0.0.1";

/** @type {Map<string, string[]>} */
const txtRecords = new Map();
/** @type {Map<string, string>} */
const cnameRecords = new Map();

function normalizeName(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
}

function encodeDnsName(name) {
  const clean = normalizeName(name);
  if (!clean) {
    return Buffer.from([0]);
  }
  const parts = clean.split(".");
  const buffers = [];
  for (const label of parts) {
    const labelBuf = Buffer.from(label, "utf8");
    buffers.push(Buffer.from([labelBuf.length]), labelBuf);
  }
  buffers.push(Buffer.from([0]));
  return Buffer.concat(buffers);
}

function decodeDnsName(msg, offset) {
  const labels = [];
  let pos = offset;
  let jumped = false;
  let nextOffset = offset;
  let guard = 0;

  while (pos < msg.length && guard < 128) {
    guard += 1;
    const len = msg[pos];
    if (len === undefined) {
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      const b2 = msg[pos + 1] ?? 0;
      const ptr = ((len & 0x3f) << 8) | b2;
      if (!jumped) {
        nextOffset = pos + 2;
        jumped = true;
      }
      pos = ptr;
      continue;
    }
    if (len === 0) {
      if (!jumped) {
        nextOffset = pos + 1;
      }
      break;
    }
    pos += 1;
    labels.push(msg.subarray(pos, pos + len).toString("utf8"));
    pos += len;
  }

  return {
    name: labels.join(".").toLowerCase(),
    nextOffset,
  };
}

function buildTxtRdata(value) {
  const bytes = Buffer.from(value, "utf8");
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + 255));
    chunks.push(Buffer.from([slice.length]), slice);
  }
  if (chunks.length === 0) {
    chunks.push(Buffer.from([0]));
  }
  return Buffer.concat(chunks);
}

function buildDnsResponse(query) {
  if (query.length < 12) {
    return null;
  }

  const txId = query.readUInt16BE(0);
  const queryFlags = query.readUInt16BE(2);
  const rdFlag = queryFlags & 0x0100;
  const qdCount = query.readUInt16BE(4);

  let offset = 12;
  /** @type {Array<{ qname: string; qtype: number; qclass: number }>} */
  const questions = [];
  for (let i = 0; i < qdCount; i += 1) {
    const decoded = decodeDnsName(query, offset);
    if (decoded.nextOffset + 4 > query.length) {
      return null;
    }
    const qtype = query.readUInt16BE(decoded.nextOffset);
    const qclass = query.readUInt16BE(decoded.nextOffset + 2);
    questions.push({ qname: decoded.name, qtype, qclass });
    offset = decoded.nextOffset + 4;
  }

  const questionSection = query.subarray(12, offset);
  /** @type {Buffer[]} */
  const answerRrs = [];

  for (const q of questions) {
    const key = normalizeName(q.qname);
    if (q.qtype === 16) {
      // TXT
      const values = txtRecords.get(key) ?? [];
      for (const val of values) {
        const nameBuf = encodeDnsName(key);
        const rdata = buildTxtRdata(val);
        const rrHeader = Buffer.alloc(10);
        rrHeader.writeUInt16BE(16, 0); // TYPE TXT
        rrHeader.writeUInt16BE(q.qclass, 2); // CLASS IN
        rrHeader.writeUInt32BE(60, 4); // TTL
        rrHeader.writeUInt16BE(rdata.length, 8);
        answerRrs.push(nameBuf, rrHeader, rdata);
      }
    } else if (q.qtype === 5) {
      // CNAME
      const target = cnameRecords.get(key);
      if (target) {
        const nameBuf = encodeDnsName(key);
        const rdata = encodeDnsName(target);
        const rrHeader = Buffer.alloc(10);
        rrHeader.writeUInt16BE(5, 0); // TYPE CNAME
        rrHeader.writeUInt16BE(q.qclass, 2);
        rrHeader.writeUInt32BE(60, 4);
        rrHeader.writeUInt16BE(rdata.length, 8);
        answerRrs.push(nameBuf, rrHeader, rdata);
      }
    }
  }

  const header = Buffer.alloc(12);
  header.writeUInt16BE(txId, 0);
  // QR=1, AA=1, RD copied, RCODE=0 (NOERROR; NXDOMAIN not needed when empty answer = NODATA)
  header.writeUInt16BE(0x8400 | rdFlag, 2);
  header.writeUInt16BE(questions.length, 4);
  const anCount = answerRrs.length / 3;
  header.writeUInt16BE(anCount, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);

  return Buffer.concat([header, questionSection, ...answerRrs]);
}

const udpServer = dgram.createSocket("udp4");
udpServer.on("message", (msg, rinfo) => {
  try {
    const response = buildDnsResponse(msg);
    if (response) {
      udpServer.send(response, rinfo.port, rinfo.address);
    }
  } catch (err) {
    console.error("dns-stub UDP error:", err);
  }
});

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

const httpServer = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://${HOST}:${String(HTTP_PORT)}`);
  const pathname = url.pathname;

  try {
    if (method === "GET" && pathname === "/health") {
      jsonResponse(res, 200, {
        ok: true,
        service: "dns-stub",
        dnsPort: DNS_PORT,
      });
      return;
    }

    if (method === "POST" && pathname === "/_test/reset") {
      txtRecords.clear();
      cnameRecords.clear();
      jsonResponse(res, 200, { ok: true });
      return;
    }

    if (method === "POST" && pathname === "/_test/records") {
      const body = await readJsonBody(req);
      if (typeof body.txt === "object" && body.txt !== null) {
        for (const [host, values] of Object.entries(body.txt)) {
          const cleanHost = normalizeName(host);
          if (Array.isArray(values)) {
            txtRecords.set(
              cleanHost,
              values.map((v) => String(v)),
            );
          } else {
            txtRecords.set(cleanHost, [String(values)]);
          }
        }
      }
      if (typeof body.cname === "object" && body.cname !== null) {
        for (const [host, target] of Object.entries(body.cname)) {
          cnameRecords.set(normalizeName(host), normalizeName(target));
        }
      }
      jsonResponse(res, 200, {
        ok: true,
        txtCount: txtRecords.size,
        cnameCount: cnameRecords.size,
      });
      return;
    }

    jsonResponse(res, 404, { error: "Not Found" });
  } catch (err) {
    console.error("dns-stub HTTP error:", err);
    jsonResponse(res, 500, { error: "Internal stub error" });
  }
});

udpServer.bind(DNS_PORT, HOST, () => {
  process.stdout.write(
    `DNS stub UDP listening on ${HOST}:${String(DNS_PORT)}\n`,
  );
});

httpServer.listen(HTTP_PORT, HOST, () => {
  process.stdout.write(
    `DNS stub HTTP control listening on http://${HOST}:${String(HTTP_PORT)}\n`,
  );
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    udpServer.close(() => {
      httpServer.close(() => {
        process.exit(0);
      });
    });
  });
}
