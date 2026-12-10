import fs from "node:fs";

const file = "./frontend/src-v3.js";
let source = fs.readFileSync(file, "utf8");

function restoreButton(id, entity) {
  const pattern = new RegExp(
    '(<button\\b(?=[^>]*\\bid="' + id + '")[^>]*>)[\\s\\S]*?(</button>)',
    "g"
  );

  const matches = source.match(pattern);

  if (!matches || matches.length !== 1) {
    throw new Error("Expected exactly one button: " + id);
  }

  source = source.replace(pattern, function (_, opening, closing) {
    return opening + entity + closing;
  });
}

restoreButton("refreshBtn", "&#x21BB;");
restoreButton("flipBtn", "&#x2193;&#x2191;");

fs.writeFileSync(file, source, "utf8");
console.log("Refresh and reverse icons restored.");
