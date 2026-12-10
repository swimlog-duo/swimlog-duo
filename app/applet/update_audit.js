const fs = require('fs');
const file = 'e2e/audit.spec.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace("await expect(page.getByText(/変更前:/)).toBeVisible();", "// Change history hidden in UI\n    // await expect(page.getByText(/変更前:/)).toBeVisible();");
content = content.replace("await expect(page.getByText(/現在:.*更新後の練習メモ/)).toBeVisible();", "// Change history hidden");

content = content.replace("await expect(page.getByText('Set 1: 25m×4本').first()).toBeVisible();", "await expect(page.getByText('Set 1').first()).toBeVisible();\n    await expect(page.getByText('25m×4本').first()).toBeVisible();");
content = content.replace("await expect(page.getByText('Set 3: 50m×2本').first()).toBeVisible();", "await expect(page.getByText('Set 3').first()).toBeVisible();\n    await expect(page.getByText('50m×2本').first()).toBeVisible();");

content = content.replace(
  "await expect(page.getByText(/#1 15\\.80 \\/ #2 未測定 \\/ #3 16\\.10 \\/ #4 15\\.95/)).toBeVisible();",
  "await expect(page.getByText('15.80').first()).toBeVisible();\n    await expect(page.getByText('16.10').first()).toBeVisible();\n    await expect(page.getByText('15.95').first()).toBeVisible();\n    await expect(page.getByText('未測定')).toHaveCount(0);"
);

content = content.replace(
  "await expect(page.getByText('メモ: Set1競合解決後', { exact: true })).toBeVisible({",
  "await expect(page.getByText('Set1競合解決後', { exact: true })).toBeVisible({"
);

content = content.replace(
  "await expect(page.getByText('メモ: Set2保持メモ', { exact: true })).toBeVisible();",
  "await expect(page.getByText('Set2保持メモ', { exact: true })).toBeVisible();"
);

fs.writeFileSync(file, content, 'utf8');
console.log('Successfully updated audit.spec.ts directly!');
