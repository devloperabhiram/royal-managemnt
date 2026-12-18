// Vanilla JavaScript Bridge for 3D Card Perspective Tilt & Liquid Ambient Diagnostics
(function initGrandRoyaleJsBridge() {
  if (typeof window === 'undefined') return;
  window.__GRAND_ROYALE_BRIDGE__ = {
    version: '2.0.0',
    engine: 'Vanilla-JS-DOM-3D-Bridge',
    applyTiltEffect(el, event) {
      if (!el || !event) return;
      const rect = el.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      el.style.transform = `perspective(900px) rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg) translateY(-2px)`;
    },
    resetTiltEffect(el) {
      if (!el) return;
      el.style.transform = '';
    },
  };
})();
