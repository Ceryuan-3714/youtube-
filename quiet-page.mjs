// 静默浏览器工具：确保自动化操作时窗口不在前台、不抢焦点

// 通过 CDP 把窗口完全移出屏幕（Chrome 会恢复上次窗口状态，所以必须每次强制设置）
export async function pushOffscreen(ctx) {
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    const session = await ctx.newCDPSession(page);
    const { windowId } = await session.send('Browser.getWindowForTarget');
    // 屏幕分辨率外的负坐标；Chrome 会把 left 夹紧到 -width+40 左右，仍是不可见状态
    await session.send('Browser.setWindowBounds', {
      windowId,
      bounds: { left: -5000, top: -5000, width: 1280, height: 800, windowState: 'normal' },
    });
    return true;
  } catch { return false; }
}

// 新建页面并保持静默
export async function quietNewPage(ctx) {
  const page = await ctx.newPage();
  await pushOffscreen(ctx);
  return page;
}

// 连接后立即调用：把已有窗口推到屏幕外
export async function quietConnect(browser) {
  try {
    const ctx = browser.contexts()[0];
    if (ctx) await pushOffscreen(ctx);
  } catch {}
  return browser;
}
