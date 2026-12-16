// Monta a demonstração (pasta docs/, usada no GitHub Pages) a partir da loja real.
// A página é a mesma; o "servidor" roda no navegador e guarda os dados no aparelho.
// Uso: npm run demo
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const out = "docs";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/js`, { recursive: true });
cpSync("public/img", `${out}/img`, { recursive: true });
cpSync("public/js", `${out}/js`, { recursive: true });
for (const f of ["app.js", "shop.js", "catalog.js"]) cpSync(`src/${f}`, `${out}/js/${f}`);
cpSync("demo/demo.js", `${out}/js/demo.js`);

let html = readFileSync("public/index.html", "utf8");
if (!html.includes("</head>") || !html.includes("</body>")) throw new Error("index.html inesperado");
// Por padrão a demonstração não tem painel (só a loja, para mostrar a clientes).
// Para incluir o painel: npm run demo -- --com-painel
const painel = process.argv.includes("--com-painel");
html = html.replace("</head>", `<script>window.DEMO=1${painel ? "" : ";window.SEM_PAINEL=1"}</script>\n</head>`)
  .replace("</body>", '<script type="module" src="js/demo.js"></script>\n</body>');
writeFileSync(`${out}/index.html`, html);
writeFileSync(`${out}/.nojekyll`, "");
console.log("Demonstração montada em docs/");
