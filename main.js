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
      clock.textContent = 'MT';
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

  // TinySweeper: the network's training board, handed to the visitor.
  const tiny = document.querySelector('[data-tinysweeper]');

  if (tiny) {
    const grid = tiny.querySelector('[data-game-grid]');
    const status = tiny.querySelector('[data-game-status]');
    const foot = tiny.querySelector('.board__foot');
    const resetButton = tiny.querySelector('[data-game-reset]');
    const hint = tiny.querySelector('.board__hint');
    const live = document.querySelector('[data-game-live]');
    const defaultHint = hint ? hint.textContent : '';
    const SIZE = 6;
    const MINES = 4;
    const boardLabel = `TinySweeper board, ${SIZE} by ${SIZE}, ${MINES} mines`;
    const neighbours = Array.from({ length: SIZE * SIZE }, (_, index) => {
      const row = Math.floor(index / SIZE);
      const col = index % SIZE;
      const list = [];

      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (!dr && !dc) continue;
          const nextRow = row + dr;
          const nextCol = col + dc;
          if (nextRow >= 0 && nextRow < SIZE && nextCol >= 0 && nextCol < SIZE) {
            list.push(nextRow * SIZE + nextCol);
          }
        }
      }

      return list;
    });

    let cells = [];
    let elements = [];
    let started = false;
    let over = false;
    let revealedCount = 0;
    let flagCount = 0;
    let pressTimer = 0;
    let pressOrigin = null;
    let suppressClick = false;
    let touchPress = false;

    const announce = (message) => {
      if (live) live.textContent = message;
    };

    const describe = (cell) => {
      const row = Math.floor(cell.index / SIZE) + 1;
      const col = (cell.index % SIZE) + 1;
      const position = `Row ${row}, column ${col}`;

      if (cell.wrong) return `${position}, wrongly flagged`;
      if (cell.flagged) return `${position}, flagged`;
      if (!cell.revealed) return `${position}, hidden`;
      if (cell.mine) return `${position}, mine`;
      if (!cell.adjacent) return `${position}, empty`;

      return `${position}, ${cell.adjacent} adjacent mine${cell.adjacent === 1 ? '' : 's'}`;
    };

    const paint = (cell) => {
      const button = elements[cell.index];
      if (!button) return;

      button.className = 'cell';
      button.textContent = '';
      button.removeAttribute('data-count');
      button.setAttribute('aria-label', describe(cell));
      button.setAttribute('aria-disabled', cell.revealed || over ? 'true' : 'false');
      button.setAttribute('aria-keyshortcuts', 'F');

      if (cell.revealed) {
        button.classList.add('is-revealed');

        if (cell.mine) {
          button.classList.add('is-mine');
        } else if (cell.adjacent) {
          button.textContent = String(cell.adjacent);
          button.dataset.count = String(cell.adjacent);
        } else {
          button.classList.add('is-zero');
        }
      }

      if (cell.flagged) button.classList.add('is-flagged');
      if (cell.wrong) button.classList.add('is-wrong');
      if (cell.hit) button.classList.add('is-hit');
    };

    const setStatus = (message) => {
      if (status) status.textContent = message;
    };

    const updateIdleStatus = () => {
      if (over) return;
      setStatus(flagCount ? `${flagCount} flagged` : `${SIZE} × ${SIZE} / ${MINES} mines`);
    };

    const finishWin = () => {
      over = true;
      tiny.classList.add('is-won');

      cells.forEach((cell) => {
        if (cell.mine) {
          cell.revealed = true;
          cell.flagged = false;
        }
      });

      cells.forEach(paint);
      setStatus('Cleared');
      if (hint) hint.textContent = 'Cleared. New board to play again.';
      announce('Board cleared. All safe cells found.');
    };

    const finishLoss = (hitIndex) => {
      over = true;
      cells[hitIndex].hit = true;
      tiny.classList.add('is-lost');

      cells.forEach((cell) => {
        if (cell.mine) {
          cell.revealed = true;
          cell.flagged = false;
        } else if (cell.flagged) {
          cell.wrong = true;
        }
      });

      cells.forEach(paint);
      setStatus('Boom');
      if (hint) hint.textContent = 'Mine hit. New board to try again.';
      announce('Mine hit. The board is over. Start a new board to try again.');
    };

    const plantMines = (safeIndex) => {
      const safe = new Set([safeIndex]);
      const candidates = cells.map((cell) => cell.index).filter((index) => !safe.has(index));

      for (let i = candidates.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }

      candidates.slice(0, MINES).forEach((index) => {
        cells[index].mine = true;
      });

      cells.forEach((cell) => {
        cell.adjacent = neighbours[cell.index].filter((index) => cells[index].mine).length;
      });

      started = true;
    };

    const dig = (index) => {
      if (over) return;

      const cell = cells[index];
      if (!cell || cell.revealed || cell.flagged) return;

      if (!started) plantMines(index);

      if (cell.mine) {
        cell.revealed = true;
        revealedCount += 1;
        finishLoss(index);
        return;
      }

      const queue = [index];

      while (queue.length) {
        const next = queue.pop();
        const current = cells[next];
        if (current.revealed || current.flagged) continue;

        current.revealed = true;
        revealedCount += 1;
        paint(current);

        if (!current.adjacent) {
          neighbours[next].forEach((nearby) => {
            if (!cells[nearby].revealed && !cells[nearby].flagged) queue.push(nearby);
          });
        }
      }

      if (revealedCount === SIZE * SIZE - MINES) finishWin();
    };

    const toggleFlag = (index) => {
      if (over) return;

      const cell = cells[index];
      if (!cell || cell.revealed) return;

      cell.flagged = !cell.flagged;
      flagCount = cells.reduce((total, item) => total + (item.flagged ? 1 : 0), 0);
      paint(cell);
      updateIdleStatus();
    };

    const clearPress = () => {
      if (pressTimer) {
        window.clearTimeout(pressTimer);
        pressTimer = 0;
      }
      pressOrigin = null;
    };

    const indexOfTarget = (target) => {
      const button = target && target.closest ? target.closest('.cell') : null;
      if (!button || !grid.contains(button)) return -1;
      return Number(button.dataset.index);
    };

    const reset = (withAnnouncement = true) => {
      clearPress();
      cells = Array.from({ length: SIZE * SIZE }, (_, index) => ({
        index,
        mine: false,
        adjacent: 0,
        revealed: false,
        flagged: false,
        hit: false,
        wrong: false
      }));
      elements = [];
      started = false;
      over = false;
      revealedCount = 0;
      flagCount = 0;
      suppressClick = false;

      tiny.classList.remove('is-won', 'is-lost');
      tiny.removeAttribute('aria-hidden');
      if (foot) foot.hidden = false;
      if (hint) hint.textContent = defaultHint;

      grid.innerHTML = '';
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', boardLabel);
      grid.setAttribute('aria-describedby', 'tinysweeper-hint');

      cells.forEach((cell) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cell';
        button.dataset.index = String(cell.index);
        grid.appendChild(button);
        elements.push(button);
      });

      cells.forEach(paint);
      setStatus(`${SIZE} × ${SIZE} / ${MINES} mines`);

      if (withAnnouncement) announce('New board. Four mines hidden.');
    };

    grid.addEventListener('click', (event) => {
      const index = indexOfTarget(event.target);
      if (index < 0) return;

      if (suppressClick) {
        suppressClick = false;
        return;
      }

      dig(index);
    });

    grid.addEventListener('contextmenu', (event) => {
      const index = indexOfTarget(event.target);
      if (index < 0) return;

      event.preventDefault();
      clearPress();

      if (touchPress || suppressClick) return;
      toggleFlag(index);
    });

    grid.addEventListener('keydown', (event) => {
      if (event.key.toLowerCase() !== 'f') return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const index = indexOfTarget(event.target);
      if (index < 0) return;

      event.preventDefault();
      toggleFlag(index);
    });

    grid.addEventListener('pointerdown', (event) => {
      touchPress = event.pointerType !== 'mouse';
      if (!touchPress || over) return;

      const index = indexOfTarget(event.target);
      if (index < 0) return;

      clearPress();
      suppressClick = false;
      pressOrigin = { x: event.clientX, y: event.clientY };
      pressTimer = window.setTimeout(() => {
        pressTimer = 0;
        suppressClick = true;
        toggleFlag(index);
        if (navigator.vibrate) navigator.vibrate(8);
        window.setTimeout(() => {
          suppressClick = false;
        }, 700);
      }, 460);
    });

    grid.addEventListener('pointermove', (event) => {
      if (!pressOrigin || !pressTimer) return;
      if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > 10) {
        clearPress();
      }
    });

    grid.addEventListener('pointerup', clearPress);
    grid.addEventListener('pointercancel', clearPress);
    grid.addEventListener('pointerleave', clearPress);

    if (resetButton) {
      resetButton.addEventListener('click', () => reset());
    }

    reset(false);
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
