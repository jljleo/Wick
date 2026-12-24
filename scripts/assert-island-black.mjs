import assert from 'node:assert/strict';

export async function assertIslandBlack(page) {
  const failures = await page.evaluate(() => {
    const black = 'rgb(0, 0, 0)';
    const clear = 'rgba(0, 0, 0, 0)';
    const errors = [];
    const shell = document.querySelector('.island-shell');
    if (!shell) return ['缺少灵动岛'];
    for (const element of document.querySelectorAll('html, body, #root, .companion-root')) {
      if (getComputedStyle(element).backgroundColor !== clear) errors.push(element.tagName + ' 画布不透明');
    }
    if (getComputedStyle(document.documentElement).colorScheme !== 'dark') errors.push('原生控件未锁定深色');
    for (const element of document.querySelectorAll(
      '.island-shell, .island-drawer, .island-card, .island-task-card, .island-side-task, .island-result-pair, .island-delivery-merged-offer, '
      + '.island-quicklook-body, .quick-look, .safe-markdown th, .artifact-gallery li, .island-grouped-queue, .island-grouped-item, '
      + '.island-select-content, [data-radix-popper-content-wrapper] > [role="dialog"]',
    )) {
      const style = getComputedStyle(element);
      const overBlack = element.matches('.island-drawer, .island-card') && style.backgroundColor === clear;
      if ((!overBlack && style.backgroundColor !== black) || style.backgroundImage !== 'none' || style.opacity !== '1') {
        errors.push(element.className + ' ' + style.background + ' opacity=' + style.opacity);
      }
    }
    const ears = shell.querySelectorAll('.island-ear');
    if (ears.length !== (shell.classList.contains('has-ears') ? 2 : 0)) errors.push('刘海两侧与展开状态不符');
    for (const ear of ears) {
      const style = getComputedStyle(ear);
      if (style.color !== black || style.opacity !== '1' || style.transitionDuration !== '0s') {
        errors.push('刘海两侧未保持纯黑 ' + style.color + ' opacity=' + style.opacity + ' transition=' + style.transitionDuration);
      }
    }
    return errors;
  });
  assert.deepEqual(failures, [], '灵动岛应全程保持纯黑，外围画布必须透明');
}
