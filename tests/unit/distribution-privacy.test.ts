import { afterEach, expect, it, vi } from "vitest";
import type { ServiceContext } from "@ocean/services";
import { review, reviewSchema, verifiedBody } from "../../apps/web/lib/server/confirmation";
import { MODULES, visible } from "../../apps/web/lib/nav";

const confirmation = vi.hoisted(() => vi.fn());
vi.mock("@ocean/services", () => ({ getSendConfirmation: confirmation }));

afterEach(() => { vi.unstubAllEnvs(); confirmation.mockReset(); });

it("keeps destination details server side and binds consent to the reviewed destination", async () => {
  vi.stubEnv("AUTH_SECRET", "test-only");
  const ctx = { scope: { userId: "operator", isSuperAdmin: false } } as ServiceContext;
  const detail = {
    deliveryId: "release-1", mode: "PRODUCTION", upc: "123", totalBytes: "42", canSend: true,
    partner: "private-name", targetHost: "private-host", remoteFolder: "private-path",
    ruleFingerprint: "private-rules", hostKeyFingerprint: "private-key",
  };
  confirmation.mockResolvedValue(detail);
  const data = await review(ctx, detail.deliveryId);
  expect(JSON.stringify(data)).not.toContain("private-");
  if (!("review" in data)) throw Error("Expected a public confirmation");
  const body = reviewSchema.parse({ confirm: true, review: data.review, idempotencyKey: "0123456789abcdef" });
  expect(reviewSchema.safeParse({ ...body, confirm: false }).success).toBe(false);
  const verified = await verifiedBody(ctx, detail.deliveryId, body);
  expect(verified.expected.remoteDir).toBe(detail.remoteFolder);
  await expect(verifiedBody(ctx, detail.deliveryId, verified)).rejects.toThrow();
  confirmation.mockResolvedValue({ ...detail, targetHost: "another-host" });
  await expect(verifiedBody(ctx, detail.deliveryId, body)).rejects.toThrow();
});

it("hides technical settings from operators while retaining distribution access", () => {
  const perms = new Set(["partner.read", "release.read", "delivery.read"]);
  const links = MODULES.flatMap(m => m.items).filter(i => visible(i, perms)).map(i => i.href);
  expect(links).toContain("/distribution/status");
  expect(links).not.toContain("/settings/partners");
  expect(links).not.toContain("/settings/partner-rules");
  expect(links).not.toContain("/settings/sftp");
});
