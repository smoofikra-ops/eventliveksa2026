// Adds site-wide entity data (verified repo facts only) and per-route schema to seo/routes.json,
// and cleans animation artefacts out of the captured static copy.
// Run after extract-routes (see "seo:extract" in package.json):  node seo/enrich.mjs
//
// Fact sources (nothing here is invented):
// - Name, logo, description, phone, email, city: index.html, src/App.tsx (footer/contact), src/LanguageContext.tsx
// - Official social profiles: owner-supplied list in docs/seo-social-audit-2026-11-01.md
//   (branch dev/eventlive-social-schema-seo-20261101). X/Twitter is NOT included (owner did not confirm it).
// - Google Maps place: the map embed in src/App.tsx (MapSection).
// - Service pages: public/services/*/index.html (static, already live) + React routes.
// Not included on purpose (needs owner input): street address, postal code, opening hours,
// founder/legal name, CR number, ratings/reviews.
import fs from "node:fs";
import path from "node:path";

const f = "seo/routes.json";
const cfg = JSON.parse(fs.readFileSync(f, "utf8"));
const site = "https://www.eventliveksa.com";
const ORG = `${site}/#organization`;
const LOGO = "https://nmolabs-cdn.b-cdn.net/eventlive/brand/logos/eventlive-logo-03.png";
const PHONE = "+966555663931";
const EMAIL = "Hello@eventliveksa.com";
const SA = { "@type": "Country", name: "المملكة العربية السعودية" };

cfg.site = site;
cfg.lang = "ar"; cfg.dir = "rtl"; cfg.locale = "ar_SA"; cfg.siteName = "EventLive KSA | إيفنت لايف";
cfg.ogImage = LOGO;
cfg.sitemap = false; // public/sitemap.xml already lists every real URL (SPA routes + static service pages)
cfg.robots = "default";
cfg.fallbackStyle = "max-width:1100px;margin:0 auto;padding:24px;line-height:1.9;color:rgba(255,255,255,0.92)";

// ---- Static service pages that already ship as standalone HTML in public/services (kept as is)
const staticServices = fs.readdirSync("public/services", { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join("public/services", d.name, "index.html")))
  .map((d) => {
    const h = fs.readFileSync(path.join("public/services", d.name, "index.html"), "utf8");
    return {
      path: `/services/${d.name}`,
      title: (h.match(/<title>([^<]*)<\/title>/) || [])[1] || d.name,
      description: (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "",
    };
  });
const servicesIndex = (() => {
  const h = fs.readFileSync("public/services/index.html", "utf8");
  return { path: "/services", title: (h.match(/<title>([^<]*)<\/title>/) || [])[1], description: (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "" };
})();
const label = (t) => t.split("|")[0].trim();

// ---- Google Maps place from the embed (feature id 0x…:0x<cid>)
const app = fs.readFileSync("src/App.tsx", "utf8");
const ftid = app.match(/!1s0x[0-9a-f]+%3A0x([0-9a-f]+)!/i);
const hasMap = ftid ? `https://maps.google.com/?cid=${BigInt("0x" + ftid[1]).toString()}` : undefined;

const serviceRoutes = [
  ...cfg.routes.filter((r) => r.path.startsWith("/services/")).map((r) => ({ path: r.path, title: r.title, description: r.description })),
  ...staticServices,
];

cfg.jsonLdGlobal = [
  {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "Organization"],
    "@id": ORG,
    name: "EventLive KSA",
    alternateName: ["إيفنت لايف", "ايفنت لايف", "EventLive"],
    url: `${site}/`,
    logo: LOGO,
    image: LOGO,
    description: "شركة سعودية متخصصة في خدمات التصوير الفوتوغرافي والفيديو والبث المباشر للفعاليات والمؤتمرات والمعارض في الرياض وجميع مناطق المملكة العربية السعودية.",
    telephone: PHONE,
    email: EMAIL,
    address: { "@type": "PostalAddress", addressLocality: "الرياض", addressCountry: "SA" },
    areaServed: SA,
    ...(hasMap ? { hasMap } : {}),
    contactPoint: { "@type": "ContactPoint", telephone: PHONE, email: EMAIL, contactType: "customer service", areaServed: "SA", availableLanguage: ["ar", "en"] },
    sameAs: [
      "https://instagram.com/eventliveksa",
      "https://www.tiktok.com/@eventlivesa",
      "https://snapchat.com/add/eventliveksa",
      "https://linkedin.com/company/eventliveksa",
    ],
    knowsAbout: ["تصوير الفعاليات", "تغطية المؤتمرات", "تصوير المعارض", "البث المباشر", "تصوير الفيديو", "التصوير الجوي بالدرون", "الإنتاج المرئي", "الإعلانات التجارية"],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "خدمات إيفنت لايف",
      itemListElement: serviceRoutes.map((s) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: label(s.title), url: `${site}${s.path}` } })),
    },
  },
  { "@context": "https://schema.org", "@type": "WebSite", "@id": `${site}/#website`, url: `${site}/`, name: "EventLive KSA | إيفنت لايف", inLanguage: "ar", publisher: { "@id": ORG } },
];

// ---- Facts for cleaning the homepage copy (captured mid-animation)
const hero = fs.readFileSync("src/CustomHeroSequence.tsx", "utf8");
const heroSub = ["fullSub1", "fullSubHighlight", "fullSub3"].map((k) => (hero.match(new RegExp(`const ${k} = '([^']*)'`)) || [])[1] || "").join("").replace(/[✨]/gu, "").trim();
const heroTitle = ["fullTitle1", "fullTitle2"].map((k) => (hero.match(new RegExp(`const ${k} = '([^']*)'`)) || [])[1] || "").join("").trim();
const counters = [...app.matchAll(/<Counter value=\{(\d+)\} \/>/g)].map((m) => +m[1]);
const lang = fs.readFileSync("src/LanguageContext.tsx", "utf8");
const tr = (k) => (lang.match(new RegExp(`'${k.replace(/\./g, "\\.")}':\\s*'([^']*)'`)) || [])[1];

const faqFrom = (html) => [...html.matchAll(/<details><summary>([\s\S]*?)<\/summary>\s*(?:<p>)?([\s\S]*?)(?:<\/p>)?\s*<\/details>/g)]
  .map((m) => ({ q: m[1].replace(/<[^>]+>/g, "").trim(), a: m[2].replace(/<[^>]+>/g, "").trim() }))
  .filter((x) => x.q && x.a);

for (const r of cfg.routes) {
  if (r.path === "/") {
    // Camera HUD overlay text (decorative) — not useful content.
    r.html = r.html.replace(/REC \d\d:\d\d:\d\d[\s\S]*?BATT \d+% /, "");
    // Hero title and subtitle are typed letter by letter; use the full text users end up seeing.
    if (heroTitle && heroSub) r.html = r.html.replace(/<h1>[^<]*<\/h1>(?:<p>[^<]*<\/p>)?/, `<h1>${heroTitle}</h1><p>${heroSub}</p>`);
    // Stats counters animate from 0; write the final values. (The middle counter's label key
    // "stats.cities" has no translation on the live site, so it's left out until the owner fixes it.)
    if (counters.length >= 3 && tr("stats.events") && tr("stats.clients"))
      r.html = r.html.replace(/(<section><h2>أرقام تتحدث<\/h2>)[\s\S]*?(<\/section>)/, `$1<ul><li>${counters[0]} ${tr("stats.events")}</li><li>${counters[2]}+ ${tr("stats.clients")}</li></ul>$2`);
  }

  const segs = r.path.split("/").filter(Boolean);
  const ld = [];
  if (segs.length) {
    const items = [{ name: "الرئيسية", item: `${site}/` }];
    if (segs[0] === "services" && segs.length > 1) items.push({ name: "الخدمات", item: `${site}/services` });
    items.push({ name: label(r.title), item: `${site}${r.path}` });
    ld.push({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map((x, i) => ({ "@type": "ListItem", position: i + 1, ...x })) });
  }
  if (segs[0] === "services" && segs.length === 2) {
    ld.push({ "@context": "https://schema.org", "@type": "Service", name: label(r.title), description: r.description, url: `${site}${r.path}`, serviceType: label(r.title), provider: { "@id": ORG }, areaServed: SA });
  }
  if (r.path === "/contact") ld.push({ "@context": "https://schema.org", "@type": "ContactPage", url: `${site}/contact`, name: label(r.title), about: { "@id": ORG } });
  // FAQPage only where the Q&A is visible on that page.
  const faqs = faqFrom(r.html);
  if (faqs.length) ld.push({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faqs.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) });
  r.jsonLd = ld;
}

const spa = (p) => cfg.routes.find((r) => r.path === p);
cfg.llms = `# EventLive KSA | إيفنت لايف

> إيفنت لايف (EventLive KSA) شركة سعودية في الرياض متخصصة في تغطية وتصوير الفعاليات والمؤتمرات والمعارض، وتصوير الفيديو والإنتاج المرئي، والبث المباشر، والتصوير الجوي بالدرون، وتخدم جميع مناطق المملكة العربية السعودية.

- الموقع: ${site}/
- الهاتف وواتساب: ${PHONE}
- البريد: ${EMAIL}
- المدينة: الرياض، المملكة العربية السعودية (التغطية في جميع مناطق المملكة)
- طلب عرض سعر: ${site}/contact

## الصفحات الرئيسية
${["/", "/portfolio", "/faq", "/contact"].map(spa).filter(Boolean).map((r) => `- [${label(r.title)}](${site}${r.path}): ${r.description}`).join("\n")}
- [${label(servicesIndex.title)}](${site}/services): ${servicesIndex.description}

## الخدمات
${serviceRoutes.map((s) => `- [${label(s.title)}](${site}${s.path}): ${s.description}`).join("\n")}

## حسابات التواصل الرسمية
- Instagram: https://instagram.com/eventliveksa
- TikTok: https://www.tiktok.com/@eventlivesa
- Snapchat: https://snapchat.com/add/eventliveksa
- LinkedIn: https://linkedin.com/company/eventliveksa
`;

fs.writeFileSync(f, JSON.stringify(cfg, null, 2) + "\n");
console.log(`[enrich] ${cfg.routes.length} routes; hero="${heroTitle}"; counters=${counters.join(",")}; map=${hasMap || "none"}; FAQ on ${cfg.routes.filter((r) => r.jsonLd.some((x) => x["@type"] === "FAQPage")).map((r) => r.path).join(", ")}`);
