import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const engineDir = path.join(projectDir, "public", "js", "engine");
const sourceFiles = ["labels.js", "analysis.js", "seed.js"];

await fs.mkdir(engineDir, { recursive: true });
for (const fileName of sourceFiles) {
  await fs.copyFile(
    path.join(projectDir, "src", fileName),
    path.join(engineDir, fileName)
  );
}

console.log(`Static engine built: ${sourceFiles.join(", ")}`);
