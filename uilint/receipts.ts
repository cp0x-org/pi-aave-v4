import { defineScenario } from '@uilint/cli';
import { defineLayoutSpec, inside, gte } from '@uilint/core';

const spec = defineLayoutSpec((ctx) => {
  const main = ctx.el('main', 'Receipt column');
  ctx.must(inside(main, ctx.view, { left: gte(0), right: gte(0) }, 'All receipts fit horizontally'));
});

export default defineScenario('receipts', async (runtime) => {
  await runtime.goto('index.html');
  const page = runtime.page;
  await page.waitForSelector('section a');
  const result = await page.evaluate(() => {
    const failures = [];
    const sections = [...document.querySelectorAll('section')];
    if (!sections.length || !document.body.textContent?.includes('Confirmation unavailable')) failures.push('incomplete fixture');
    if (!document.body.textContent?.includes('No submission recorded')) failures.push('missing interrupted step');
    if (document.querySelector('section [role="progressbar"]')) failures.push('settled steps have a progress spinner');
    if (document.documentElement.scrollWidth > window.innerWidth) failures.push('horizontal overflow');
    for (const card of sections) {
      if (!card.querySelector('[data-receipt-summary]')?.textContent?.includes('Supply ')) failures.push('missing operation summary');
      const links = [...card.querySelectorAll('a')];
      if (links.length !== 3 || !links.some((link) => link.textContent === 'Original transaction'))
        failures.push('missing transaction links');
      for (const el of card.querySelectorAll<HTMLElement>('a, .MuiStepLabel-label, .MuiTypography-root')) {
        const rect = el.getBoundingClientRect();
        if (!rect.height || rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
          failures.push(el.textContent);
      }
    }
    return failures;
  });
  if (result.length) throw Error(JSON.stringify(result));
  await runtime.snapshot('receipts', spec);
});
