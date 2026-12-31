// Page animations (GSAP). If GSAP fails to load, the page simply stays static.
(() => {
  if (!window.gsap) return;

  gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => {
    // Entrance: header, then page blocks one by one, then footer.
    // Panels on the home page already have a CSS animation, so only their card is moved here.
    const blocks = gsap.utils.toArray(
      'body > header, main > :not(.panel), main .hero-headline, main .hero-sub, #sub-inet-send > .card, body > .site-footer'
    ).filter((el) => !el.classList.contains('hero'));

    // CSS transitions on the same elements would fight the tween, so pause them meanwhile.
    gsap.set(blocks, { transition: 'none' });
    gsap.from(blocks, {
      opacity: 0,
      y: 16,
      duration: 0.6,
      ease: 'power3.out',
      stagger: 0.07,
      clearProps: 'opacity,transform,translate,rotate,scale,transition',
    });

    // Rising steam on the coffee cup logo. Stops within 5 seconds.
    const steam = gsap.utils.toArray('.wordmark path[stroke]');
    if (steam.length) {
      gsap.to(steam, {
        y: -1.5,
        opacity: 0.3,
        duration: 1,
        ease: 'sine.inOut',
        stagger: 0.35,
        repeat: 3,
        yoyo: true,
      });
    }
  });
})();
