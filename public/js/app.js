import { createGift } from './api.js';

function showToast(message, isError = false) {
  const stack = document.querySelector('.toast-stack') || document.body.appendChild(
    Object.assign(document.createElement('div'), { className: 'toast-stack' }),
  );
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  stack.append(toast);
  setTimeout(() => toast.remove(), 4200);
}

document.querySelectorAll('[data-create-gift]').forEach((button) => {
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    const original = button.textContent;
    button.textContent = 'Создаём альбом…';
    try {
      const result = await createGift({});
      sessionStorage.setItem('momento_last_editor_token', result.editorToken);
      window.location.assign(result.editorUrl);
    } catch (error) {
      showToast(`Не удалось создать подарок: ${error.message}`, true);
      button.disabled = false;
      button.textContent = original;
    }
  });
});

const navToggle = document.getElementById('nav-toggle');
const siteNav = document.getElementById('site-nav');
navToggle?.addEventListener('click', () => {
  const open = siteNav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', String(open));
});
siteNav?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    siteNav.classList.remove('open');
    navToggle?.setAttribute('aria-expanded', 'false');
  });
});

const revealItems = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  revealItems.forEach((item, index) => {
    item.style.transitionDelay = `${Math.min(index % 4, 3) * 70}ms`;
    observer.observe(item);
  });
} else {
  revealItems.forEach((item) => item.classList.add('is-visible'));
}
