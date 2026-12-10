import { afterEach, describe, expect, it } from "vitest";
import { getInternalRewriteOrigin } from "../../apps/web/src/proxy";

describe("Gate 6 proxy getInternalRewriteOrigin()", () => {
  const originalHostname = process.env.HOSTNAME;
  const originalPort = process.env.PORT;
  const originalVercel = process.env.VERCEL;

  afterEach(() => {
    if (originalHostname === undefined) {
      delete process.env.HOSTNAME;
    } else {
      process.env.HOSTNAME = originalHostname;
    }
    if (originalPort === undefined) {
      delete process.env.PORT;
    } else {
      process.env.PORT = originalPort;
    }
    if (originalVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = originalVercel;
    }
  });

  it("maps HOSTNAME=0.0.0.0 to http://127.0.0.1:<port> for standalone HTTPS Caddy termination", () => {
    delete process.env.VERCEL;
    process.env.HOSTNAME = "0.0.0.0";
    process.env.PORT = "3000";
    expect(getInternalRewriteOrigin()).toBe("http://127.0.0.1:3000");
    expect(getInternalRewriteOrigin("3005")).toBe("http://127.0.0.1:3005");
  });

  it("preserves localhost and custom hostnames on http:// with default or custom port", () => {
    delete process.env.VERCEL;
    delete process.env.HOSTNAME;
    delete process.env.PORT;
    expect(getInternalRewriteOrigin()).toBe("http://localhost:3000");

    process.env.HOSTNAME = "web.internal";
    process.env.PORT = "4100";
    expect(getInternalRewriteOrigin()).toBe("http://web.internal:4100");
    expect(getInternalRewriteOrigin("8080")).toBe("http://web.internal:8080");
  });

  it("uses the request origin for internal rewrites on Vercel", () => {
    process.env.VERCEL = "1";
    process.env.HOSTNAME = "127.0.0.1";
    expect(getInternalRewriteOrigin("3000", "https://haatghor.vercel.app/root"))
      .toBe("https://haatghor.vercel.app");
  });
});
