// js/auth-guard.js — аварийная страховка страницы входа.
//
// Зачем отдельный файл. Всё остальное на auth.html грузится с defer или как
// модуль. Если хоть один из этих файлов не доехал (service worker отдал
// пустой ответ, оборвалась сеть, старый кэш), форма остаётся без обработчиков:
// нажатие «Войти» уходит обычным GET, браузер перезагружает auth.html, поля
// очищаются — входа нет и сообщения нет. Ровно так это выглядит для игрока:
// «ввожу данные, нажимаю — ничего не происходит».
//
// Этот файл — единственный на странице входа, который подключается первым,
// без defer и без единой зависимости (никаких t(), currentLang, toast и
// бандла): он обязан работать, даже если не загрузилось всё остальное.
// Как только js/auth.js навесит настоящие обработчики, он выставит
// window.pestovoAuthReady — сторож замолкает и не мешает входу.
(function () {
    'use strict';

    function isEn() {
        try { return typeof currentLang !== 'undefined' && currentLang === 'en'; } catch (e) { return false; }
    }

    // Готовы ли настоящие обработчики входа (их выставляет js/auth.js).
    function ready() {
        try { return typeof window.pestovoAuthReady === 'function' && window.pestovoAuthReady(); } catch (e) { return false; }
    }

    function showReason() {
        var er = document.getElementById('login-error') || document.getElementById('register-error');
        if (!er) return false;
        var msg = isEn()
            ? 'Sign-in did not start: the page scripts did not load. Reload the page (or tap the site version number to clear the cache) and try again.'
            : 'Вход не начался: не загрузились скрипты страницы. Перезагрузите страницу (или нажмите на номер версии сайта, чтобы сбросить кэш) и попробуйте снова.';
        if (er.textContent !== msg) er.textContent = msg;
        er.classList.remove('hidden');
        return false;
    }

    // Перехват на фазе capture: работает и для клика по кнопке, и для Enter
    // в поле пароля. Если настоящие обработчики готовы — форма идёт обычным
    // порядком, ничто не мешает.
    function attach() {
        ['login-form', 'register-form'].forEach(function (id) {
            var form = document.getElementById(id);
            if (!form) return;
            form.addEventListener('submit', function (ev) {
                if (ready()) return;
                if (ev && ev.preventDefault) ev.preventDefault();
                showReason();
                return false;
            }, true);
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
    else attach();
})();
