// Each browser controls its own view. The capture service has no HTTP commands.
window.liveView = {origin:null, paused:false};
const notice = document.createElement('div');
notice.setAttribute('role','status');
notice.style.cssText='position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:100;background:#142137;color:white;padding:7px 16px;border-radius:12px';
notice.textContent='正在连接实时数据…';
document.body.append(notice);

async function pullFrame() {
  const controller = new AbortController();
  const deadline = setTimeout(()=>controller.abort(), 6000);
  try {
    if (document.hidden || liveView.paused) return;
    const response = await fetch('/api/live', {cache:'no-store',signal:controller.signal});
    if (!response.ok) throw new Error('No live data');
    const {snapshot:data, origin} = await response.json();
    if (liveView.paused) return;
    liveView.origin = origin;
    const first = !snapshot || data.second < snapshot.second;
    window.receive(first?'start':'data',data);
    notice.hidden = true;
  } catch {
    notice.hidden = false;
    notice.textContent = '实时数据已中断，正在重新连接…';
  } finally {
    clearTimeout(deadline);
    setTimeout(pullFrame, 1000);
  }
}
window.ipc = {postMessage(message) {
  const {action} = JSON.parse(message);
  if (action==='ready') pullFrame();
  if (action==='pause' && snapshot) {
    liveView.paused = !liveView.paused;
    state.paused = liveView.paused;
    updateBar();
    restartAnimation();
  }
}};
