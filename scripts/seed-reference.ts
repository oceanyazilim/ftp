/** Idempotent reference data: roles/permissions, partner + rule defaults, genres, languages, territories. Never touches business data. */
import { COUNTRIES, countryName, GENRES, LANGUAGES } from "@ocean/metadata";

async function main() {
  const { prisma } = await import("@ocean/database");
  const { ensurePartner, seedRolesAndPermissions } = await import("@ocean/services");
  await seedRolesAndPermissions();
  await ensurePartner("zvonko-digital");
  for (const [i, g] of GENRES.entries()) await prisma.genre.upsert({ where: { name: g }, create: { name: g, sortOrder: i }, update: { sortOrder: i } });
  for (const l of LANGUAGES) await prisma.language.upsert({ where: { code: l.code }, create: l, update: { name: l.name } });
  for (const c of ["WW", ...COUNTRIES]) await prisma.territory.upsert({ where: { code: c }, create: { code: c, name: countryName(c) }, update: {} });
  console.log(`Reference data ready: ${GENRES.length} genres, ${LANGUAGES.length} languages, ${COUNTRIES.length + 1} territories.`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
