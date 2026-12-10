import { build } from "vite";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.join(root, "frontend");
const output = path.join(root, "dist");

console.log("QMSwap Production Build");
console.log("Working directory:", process.cwd());
console.log("Project root:", root);
console.log("Frontend:", frontend);
console.log("Output:", output);

await build({
    root: frontend,
    mode: "production",
    build: {
        outDir: output,
        emptyOutDir: true,
        write: true
    }
});

const pages = [
    "index.html",
    "market.html",
    "swap.html",
    "portfolio.html",
    "history.html"
];

for (const page of pages) {
    const file = path.join(output, page);

    if (!fs.existsSync(file)) {
        throw new Error("Missing build output: " + file);
    }

    console.log("VERIFIED:", page, fs.statSync(file).size, "bytes");
}

console.log("Output files:", fs.readdirSync(output));
console.log("QMSWAP PRODUCTION BUILD VERIFIED");