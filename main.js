(() => {
  const doc = document.documentElement;
  doc.classList.add('js');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Local time in Edmonton, shown in the top bar.
  const clock = document.querySelector('[data-clock]');
  if (clock) {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Edmonton',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZoneName: 'short'
      });
      const updateClock = () => {
        clock.textContent = formatter.format(new Date());
      };
      updateClock();
      window.setInterval(updateClock, 30000);
    } catch {
      clock.textContent = '';
    }
  }

  // Full-screen index.
  const menu = document.getElementById('index-menu');
  const menuOpen = document.querySelector('[data-menu-open]');

  if (menu && menuOpen) {
    if (typeof menu.showModal !== 'function') {
      menuOpen.hidden = true;
    } else {
      const closeMenu = () => {
        if (menu.open) menu.close();
      };

      menuOpen.addEventListener('click', () => {
        menu.showModal();
        menuOpen.setAttribute('aria-expanded', 'true');
      });

      menu.querySelectorAll('[data-menu-close]').forEach((button) => {
        button.addEventListener('click', closeMenu);
      });

      menu.querySelectorAll('a[href^="#"]').forEach((link) => {
        link.addEventListener('click', closeMenu);
      });

      menu.addEventListener('click', (event) => {
        if (event.target === menu) closeMenu();
      });

      menu.addEventListener('close', () => {
        menuOpen.setAttribute('aria-expanded', 'false');
        menuOpen.focus();
      });
    }
  }

  // Move the greeting rows sideways as the hero scrolls out.
  const hero = document.querySelector('.hero');
  const greetingLines = Array.from(document.querySelectorAll('[data-shift]'));

  if (hero && greetingLines.length && !reduceMotion.matches) {
    const motion = greetingLines.map((line) => ({
      node: line,
      base: Number.parseFloat(line.dataset.base || '0'),
      speed: Number.parseFloat(line.dataset.speed || '1'),
      direction: Number.parseFloat(line.dataset.dir || '1')
    }));

    let target = 0;
    let current = 0;
    let frame = 0;

    const paint = () => {
      motion.forEach((item) => {
        const shift = item.base + current * item.speed * item.direction;
        item.node.style.setProperty('--shift', `${shift.toFixed(3)}vw`);
      });
    };

    const tick = () => {
      frame = 0;
      const distance = target - current;

      if (Math.abs(distance) < 0.01) {
        current = target;
        paint();
        return;
      }

      current += distance * 0.16;
      paint();
      frame = window.requestAnimationFrame(tick);
    };

    const readScroll = () => {
      const travel = Math.max(hero.offsetHeight * 0.9, 1);
      const progress = Math.min(Math.max(window.scrollY, 0) / travel, 1);
      target = progress * 26;
      if (!frame) frame = window.requestAnimationFrame(tick);
    };

    paint();
    window.addEventListener('scroll', readScroll, { passive: true });
    window.addEventListener('resize', readScroll);
    readScroll();
  }

  // Reveal the printed sections as they enter the viewport.
  const revealItems = Array.from(document.querySelectorAll('.reveal'));

  if (revealItems.length) {
    if ('IntersectionObserver' in window && !reduceMotion.matches) {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      }, {
        threshold: 0.08,
        rootMargin: '0px 0px -8% 0px'
      });

      revealItems.forEach((item) => observer.observe(item));
    } else {
      revealItems.forEach((item) => item.classList.add('is-visible'));
    }
  }
})();
