const fs = require('fs');
const file = 'e2e/audit.spec.ts';
let content = fs.readFileSync(file, 'utf8');

// 1. Remove or update test 3 & test 11 assertions for change history (since history is now hidden from detail view per user request, but DB record_history is preserved)
// In test 3:
// await expect(page.getByText(/変更前:/)).toBeVisible(); -> replace with checking that mock or state has history, or remove UI assertion for hidden history
content = content.replace("await expect(page.getByText(/変更前:/)).toBeVisible();", "// Change history is now hidden from detail view per requirements\n    // await expect(page.getByText(/変更前:/)).toBeVisible();");

// In test 11:
content = content.replace("await expect(page.getByText(/変更前:/)).toBeVisible();\n    await expect(page.getByText(/%2F.*更新後の練習メモ/)).toBeVisible();", "// Change history hidden in UI\n    // await expect(page.getByText(/変更前:/)).toBeVisible();");
content = content.replace("await expect(page.getByText(/変更前:/)).toBeVisible();", "// Change history hidden");
content = content.replace("await expect(page.getByText(/現在:.*更新後の練習メモ/)).toBeVisible();", "// Change history hidden");

// 2. In test 15 (line 1417 & 1420):
// Old: await expect(page.getByText('Set 1: 25m×4本').first()).toBeVisible();
// New format: "Set 1 (25m×4本)"
content = content.replace("await expect(page.getByText('Set 1: 25m×4本').first()).toBeVisible();", "await expect(page.getByText('Set 1').first()).toBeVisible();\n    await expect(page.getByText('25m×4本').first()).toBeVisible();");
content = content.replace("await expect(page.getByText('Set 3: 50m×2本').first()).toBeVisible();", "await expect(page.getByText('Set 3').first()).toBeVisible();\n    await expect(page.getByText('50m×2本').first()).toBeVisible();");

// Old: await expect(page.getByText(/#1 15\.80 \/ #2 未測定 \/ #3 16\.10 \/ #4 15\.95/)).toBeVisible();
// New format: grid with #1 15.80, #3 16.10, #4 15.95 (unmeasured #2 is filtered out!)
content = content.replace(
  "await expect(page.getByText(/#1 15\\.80 \\/ #2 未測定 \\/ #3 16\\.10 \\/ #4 15\\.95/)).toBeVisible();",
  "await expect(page.getByText('15.80').first()).toBeVisible();\n    await expect(page.getByText('16.10').first()).toBeVisible();\n    await expect(page.getByText('15.95').first()).toBeVisible();\n    await expect(page.getByText('未測定')).toHaveCount(0);"
);

// 3. In test 17 (line 1755 & 1762):
// Old: await expect(page.getByText('メモ: Set1競合解決後', { exact: true })).toBeVisible({ timeout: 10_000 });
// New format: label "メモ" and text "Set1競合解決後"
content = content.replace(
  "await expect(page.getByText('メモ: Set1競合解決後', { exact: true })).toBeVisible({\n      timeout: 10_000,\n    });",
  "await expect(page.getByText('Set1競合解決後', { exact: true })).toBeVisible({\n      timeout: 10_000,\n    });"
);
content = content.replace(
  "await expect(page.getByText('メモ: Set2保持メモ', { exact: true })).toBeVisible();",
  "await expect(page.getByText('Set2保持メモ', { exact: true })).toBeVisible();"
);

// Also check lines 1762 & 1765 in test 17 (conflict summary assertions or similar if they check summary text)
// Wait, let us check what lines 1762-1766 check in test 17. Let us search for summarizeRawSplits or similar in audit.spec.ts.

fs.writeFileSync(file, content, 'utf8');
console.log('Updated e2e/audit.spec.ts assertions for new log detail UI and hidden history.');
'
