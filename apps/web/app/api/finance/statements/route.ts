import { z } from "zod";
import { generateStatements, listStatements } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "finance.read" }, async ({ ctx, req }) => listStatements(ctx, Number(req.nextUrl.searchParams.get("page") ?? 1)));
export const POST = route({ permission: "finance.export", body: z.object({ periodStart: z.string().regex(/^\d{4}-\d{2}$/), periodEnd: z.string().regex(/^\d{4}-\d{2}$/) }) }, async ({ ctx, body }) => generateStatements(ctx, body));
