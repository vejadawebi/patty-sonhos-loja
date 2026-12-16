// Monta a demonstração (pasta docs/, usada no GitHub Pages) a partir da loja real.
// A página é a mesma; o "servidor" roda no navegador e guarda os dados no aparelho.
// Uso: npm run demo
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const src = readFileSync("public/index.html", "utf8");
if (!src.includes("</head>") || !src.includes("</body>")) throw new Error("index.html inesperado");
rmSync("docs", { recursive: true, force: true });

function monta(out, flags) {
  mkdirSync(`${out}/js`, { recursive: true });
  cpSync("public/img", `${out}/img`, { recursive: true });
  cpSync("public/js", `${out}/js`, { recursive: true });
  for (const f of ["app.js", "shop.js", "catalog.js"]) cpSync(`src/${f}`, `${out}/js/${f}`);
  cpSync("demo/demo.js", `${out}/js/demo.js`);
  const html = src.replace("</head>", `<script>${flags}</script>\n</head>`)
    .replace("</body>", '<script type="module" src="js/demo.js"></script>\n</body>');
  writeFileSync(`${out}/index.html`, html);
}

// docs/          loja completa (sem o painel, para mostrar a clientes; com: npm run demo -- --com-painel)
// docs/vitrine/  versão vitrine: sem pagamento no site, a sacola manda o pedido pronto no WhatsApp
// docs/proposta/ proposta comercial (copiada de proposta/)
const painel = process.argv.includes("--com-painel");
monta("docs", `window.DEMO=1${painel ? "" : ";window.SEM_PAINEL=1"}`);
monta("docs/vitrine", "window.DEMO=1;window.SEM_PAINEL=1;window.VITRINE=1");
if (existsSync("proposta")) cpSync("proposta", "docs/proposta", { recursive: true });
writeFileSync("docs/.nojekyll", "");
console.log("Demonstrações montadas em docs/ e docs/vitrine/");
