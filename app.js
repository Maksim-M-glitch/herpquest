"use strict";

/* HerpQuest landing page: reviews + fullscreen game launcher. */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const STORAGE_KEY = "herpquest_review_v1";
const LOCAL_REVIEWS_KEY = "herpquest_reviews_local_v1";
const DEVICE_KEY = "herpquest_device_v1";
const RATING_WORDS = ["", "Ужасно", "Так себе", "Нормально", "Отлично", "Легендарно!"];

const state = {
    rating: 0,
    reviews: [],
    myReview: null,
    submitting: false,
    gameLoaded: false,
    gameStarted: false,
};

function readStore(key) {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch (error) {
        return null;
    }
}

function writeStore(key, value) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        // Приватный режим/переполнение storage не должны ломать страницу.
    }
}

function removeStore(key) {
    try {
        window.localStorage.removeItem(key);
    } catch (error) {
        // ignore
    }
}

function randomId() {
    try {
        if (window.crypto && window.crypto.randomUUID) {
            return window.crypto.randomUUID().replace(/-/g, "").slice(0, 32);
        }
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch (error) {
        return "hq" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }
}

function getDeviceId() {
    let id = readStore(DEVICE_KEY);
    if (typeof id !== "string" || id.length < 8) {
        id = randomId();
        writeStore(DEVICE_KEY, id);
    }
    return id;
}

const DEVICE_ID = getDeviceId();

/* --------------------------------------------------------------------------
   Облако отзывов: Supabase REST + локальный режим
   --------------------------------------------------------------------------
   Ключи приходят из config.js (window.HERPQUEST_CONFIG). Если хотя бы один
   пустой — работаем локально, чтобы лендинг оставался живым без настроек.
   И в облаке, и локально слой отдаёт одинаковые объекты отзыва, поэтому
   вся отрисовка ниже не знает, откуда пришли данные.
   -------------------------------------------------------------------------- */
const CFG = Object.assign(
    {
        SUPABASE_URL: "",
        SUPABASE_ANON_KEY: "",
        SUPABASE_TABLE: "reviews",
        REVIEWS_LIMIT: 60,
    },
    window.HERPQUEST_CONFIG || {}
);

/* Почему облако может быть выключено:
     "empty" — ключи не заполнены в config.js (обычное состояние шаблона);
     "url"   — SUPABASE_URL не похож на адрес проекта Supabase.
   В обоих случаях лендинг работает локально, но подпись под отзывами разная:
   в первом случае ключи надо «заполнить», во втором — «исправить». */
function configProblem() {
    const url = String(CFG.SUPABASE_URL || "").trim();
    const key = String(CFG.SUPABASE_ANON_KEY || "").trim();
    if (!url || !key) return "empty";

    let parsed;
    try {
        parsed = new URL(url);
    } catch (error) {
        return "url";
    }
    if (!/^https?:$/.test(parsed.protocol)) return "url";
    // Частая ошибка: вместо адреса проекта (https://<ref>.supabase.co) вставлен
    // адрес сайта https://supabase.co — запросы ушли бы в 404 на каждом визите.
    if (/^(www\.)?supabase\.co$/i.test(parsed.hostname)) return "url";
    return "";
}

const CONFIG_PROBLEM = configProblem();
const CLOUD_MODE = CONFIG_PROBLEM === "";

if (CONFIG_PROBLEM === "url") {
    console.warn(
        "reviews: SUPABASE_URL должен быть адресом проекта вида " +
            "https://<project-ref>.supabase.co, а не " + CFG.SUPABASE_URL +
            ". Отзывы работают в локальном режиме."
    );
}

class ReviewError extends Error {
    constructor(message, status = 0, data = null, existing = null) {
        super(message);
        this.status = status;
        this.data = data;
        this.existing = existing;
    }
}

/* База REST-адреса. Терпим хвостовые слэши и случай, когда из дашборда
   скопировали уже готовый адрес с .../rest/v1: иначе вышло бы /rest/v1//rest/v1. */
function supabaseBase() {
    return String(CFG.SUPABASE_URL || "")
        .trim()
        .replace(/\/+$/, "")
        .replace(/\/rest\/v1$/i, "")
        .replace(/\/+$/, "");
}

function supabaseUrl() {
    const table = String(CFG.SUPABASE_TABLE || "reviews").trim() || "reviews";
    return supabaseBase() + "/rest/v1/" + encodeURIComponent(table);
}

/* Заголовки запроса. Новые ключи Supabase (sb_publishable_…) — не JWT: их
   отправляют только в apikey, иначе шлюз пытается проверить их как JWT и
   отвечает 401. Legacy anon-ключ (eyJ…) наоборот требует ещё и
   Authorization: Bearer — по нему PostgREST определяет роль anon. */
function authHeaders(key) {
    const headers = { apikey: key, Accept: "application/json" };
    if (!/^sb_/.test(key)) headers.Authorization = "Bearer " + key;
    return headers;
}

/* Один запрос к PostgREST. */
async function supabaseRequest(query, options = {}) {
    const key = String(CFG.SUPABASE_ANON_KEY || "").trim();
    const headers = Object.assign(
        authHeaders(key),
        options.body ? { "Content-Type": "application/json" } : {},
        options.headers || {}
    );

    let response;
    try {
        response = await fetch(supabaseUrl() + query, {
            method: options.method || "GET",
            headers,
            body: options.body,
            cache: "no-store",
        });
    } catch (error) {
        throw new ReviewError("Нет связи с облаком отзывов. Проверьте интернет.", 0, null);
    }

    const raw = await response.text();
    let data = null;
    if (raw) {
        try {
            data = JSON.parse(raw);
        } catch (error) {
            data = null;
        }
    }

    if (!response.ok) {
        const code = (data && data.code) || "";
        // 23505 — нарушение unique (device_key). Это и есть «вы уже оставляли».
        if (response.status === 409 || code === "23505") {
            throw new ReviewError(
                "Вы уже оставляли отзыв. Один отзыв на игрока.",
                409,
                data
            );
        }
        if (response.status === 401 || response.status === 403 || code === "42501") {
            throw new ReviewError(
                "Облако отзывов отклонило запрос. Проверьте SUPABASE_ANON_KEY и политики RLS.",
                response.status,
                data
            );
        }
        if (response.status === 404 || code === "42P01") {
            throw new ReviewError(
                "Таблица отзывов не найдена. Выполните supabase_setup.sql в SQL Editor.",
                response.status,
                data
            );
        }
        const message =
            (data && (data.message || data.hint)) ||
            "Облако отзывов вернуло ошибку " + response.status + ".";
        throw new ReviewError(message, response.status, data);
    }

    return data;
}

/* Строка Supabase -> объект отзыва лендинга.
   В базе колонка называется body (text — это имя типа), в интерфейсе — text. */
function reviewFromRow(row) {
    if (!row || typeof row !== "object") return null;
    return normalizeReview({
        rating: row.rating,
        name: row.name,
        text: row.body !== undefined && row.body !== null ? row.body : row.text,
        created_at: row.created_at,
    });
}

const MY_COLUMNS = "select=id,rating,name,body,created_at";
const MINE_QUERY =
    MY_COLUMNS + "&device_key=eq." + encodeURIComponent(DEVICE_ID) + "&limit=1";

/* Облачный режим: чтение и запись напрямую в Supabase (без своего сервера). */
const cloudStore = {
    mode: "cloud",

    async findMine() {
        const rows = await supabaseRequest("?" + MINE_QUERY);
        return Array.isArray(rows) && rows.length ? reviewFromRow(rows[0]) : null;
    },

    async load() {
        const limit = Number(CFG.REVIEWS_LIMIT) || 60;
        const rows = await supabaseRequest(
            "?" + MY_COLUMNS + "&order=created_at.desc&limit=" + limit
        );
        let mine = null;
        try {
            mine = await this.findMine();
        } catch (error) {
            // Список уже получен — не роняем страницу из-за второй выборки.
            console.warn("reviews: my review", error);
        }
        return {
            reviews: (Array.isArray(rows) ? rows : []).map(reviewFromRow).filter(Boolean),
            myReview: mine,
        };
    },

    async submit(payload) {
        const rows = await supabaseRequest("", {
            method: "POST",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({
                name: payload.name,
                rating: payload.rating,
                body: payload.text,
                device_key: DEVICE_ID,
            }),
        });
        const review = reviewFromRow(Array.isArray(rows) ? rows[0] : rows);
        if (!review) throw new ReviewError("Облако отзывов вернуло пустой ответ.", 0, rows);
        return review;
    },
};

/* Локальный режим: ключей нет — держим отзывы в localStorage.
   Правило «один отзыв» то же самое, просто проверяется по браузеру. */
const localStore = {
    mode: "local",

    readAll() {
        const rows = readStore(LOCAL_REVIEWS_KEY);
        if (!Array.isArray(rows)) return [];
        return rows.map(normalizeReview).filter(Boolean);
    },

    async findMine() {
        return normalizeReview(readStore(STORAGE_KEY));
    },

    async load() {
        return { reviews: this.readAll(), myReview: await this.findMine() };
    },

    async submit(payload) {
        const existing = await this.findMine();
        if (existing) {
            throw new ReviewError(
                "Вы уже оставляли отзыв. Один отзыв на игрока.",
                409,
                null,
                existing
            );
        }
        const review = normalizeReview({
            rating: payload.rating,
            name: payload.name,
            text: payload.text,
            created_at: new Date().toISOString(),
        });
        if (!review) throw new ReviewError("Не удалось сохранить отзыв.", 0);
        const all = this.readAll();
        all.unshift(review);
        writeStore(LOCAL_REVIEWS_KEY, all);
        return review;
    },
};

const store = CLOUD_MODE ? cloudStore : localStore;

function normalizeReview(raw) {
    if (!raw || typeof raw !== "object") return null;
    const rating = Math.max(1, Math.min(5, Number(raw.rating) || 0));
    if (!rating) return null;
    return {
        rating,
        name: String(raw.name || "Гость").slice(0, 40),
        text: String(raw.text || "").slice(0, 600),
        created_at: String(raw.created_at || ""),
    };
}

function starsText(rating) {
    const value = Math.max(0, Math.min(5, Number(rating) || 0));
    return "★".repeat(value) + "☆".repeat(5 - value);
}

function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "недавно";
    try {
        return date.toLocaleDateString("ru-RU", {
            day: "2-digit",
            month: "short",
            year: "numeric",
        });
    } catch (error) {
        return date.toLocaleDateString();
    }
}

function renderReviews(reviews) {
    const list = $("#reviewList");
    if (!list) return;
    list.replaceChildren();

    if (!Array.isArray(reviews) || reviews.length === 0) {
        const empty = document.createElement("div");
        empty.className = "review-empty";
        empty.textContent = "Пока отзывов нет. Станьте первым исследователем!";
        list.append(empty);
        $("#reviewCount").textContent = "0";
        return;
    }

    reviews.forEach((raw) => {
        const review = normalizeReview(raw);
        if (!review) return;

        const card = document.createElement("article");
        card.className = "review-card";

        const head = document.createElement("div");
        head.className = "review-card__head";

        const name = document.createElement("span");
        name.className = "review-card__name";
        name.textContent = review.name || "Гость";

        const stars = document.createElement("span");
        stars.className = "review-card__stars";
        stars.textContent = starsText(review.rating);
        stars.setAttribute("aria-label", `Оценка ${review.rating} из 5`);

        const text = document.createElement("p");
        text.className = "review-card__text";
        text.textContent = review.text;

        const date = document.createElement("time");
        date.className = "review-card__date";
        date.dateTime = review.created_at;
        date.textContent = formatDate(review.created_at);

        head.append(name, stars);
        card.append(head, text, date);
        list.append(card);
    });

    $("#reviewCount").textContent = String(list.children.length);
}

function setRating(value) {
    state.rating = Math.max(0, Math.min(5, Number(value) || 0));
    $$(".star", $("#starPicker")).forEach((star) => {
        const active = Number(star.dataset.value) <= state.rating;
        star.classList.toggle("is-on", active);
        star.setAttribute("aria-checked", String(Number(star.dataset.value) === state.rating));
    });
    const hint = $("#ratingHint");
    if (hint) {
        hint.textContent = state.rating
            ? RATING_WORDS[state.rating] + " · " + state.rating + " из 5"
            : "Нажмите на звезду";
    }
}

function showAlreadyReview(review) {
    const form = $("#reviewForm");
    const already = $("#alreadyReview");
    if (!form || !already) return;
    form.hidden = true;
    already.hidden = false;
    $("#alreadyStars").textContent = starsText(review.rating);
    $("#alreadyText").textContent = "Ваша оценка: " + starsText(review.rating) +
        ". Спасибо, что играете в HerpQuest!";
}

/* Кнопка «Оставить отзыв» с иконкой: textContent съел бы звёздочку из вёрстки. */
function setReviewButton(label, disabled) {
    const button = $("#reviewBtn");
    if (!button) return;
    const icon = document.createElement("span");
    icon.className = "pixel-btn__icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "★";
    button.replaceChildren(icon, document.createTextNode(" " + label));
    button.disabled = Boolean(disabled);
    if (disabled) {
        button.title = "Вы уже оставили отзыв — спасибо!";
        button.setAttribute("aria-label", "Вы уже оставили отзыв — спасибо!");
    } else {
        button.removeAttribute("title");
        button.removeAttribute("aria-label");
    }
}

/* Подпись под заголовком отзывов: в локальном режиме честно предупреждаем. */
function setModeNote() {
    const note = $("#reviewsMode");
    if (!note) return;
    if (store.mode === "cloud") {
        note.hidden = true;
        note.textContent = "";
        note.classList.remove("is-local");
        return;
    }
    note.hidden = false;
    note.classList.add("is-local");
    note.textContent = CONFIG_PROBLEM === "url"
        ? "Локальный режим: в config.js указан неверный SUPABASE_URL — нужен адрес " +
          "проекта вида https://<project-ref>.supabase.co. Отзывы сохраняются " +
          "только в этом браузере."
        : "Локальный режим: ключи Supabase не заданы, отзывы сохраняются только в этом браузере.";
}

function applyMyReview(raw, persist = true) {
    const review = normalizeReview(raw);
    if (!review) return;
    state.myReview = review;
    if (persist) writeStore(STORAGE_KEY, review);

    setReviewButton("ОТЗЫВ УЖЕ ОСТАВЛЕН", true);

    const note = $("#reviewState");
    if (note) {
        note.hidden = false;
        note.classList.add("is-done");
        note.textContent = "Вы уже оставили отзыв — спасибо! Ваша оценка: " +
            starsText(review.rating);
    }
    showAlreadyReview(review);
}

/* Снимает локальную блокировку: облако сказало, что отзыва у устройства нет
   (например, его удалили из таблицы) — значит можно оставить снова. */
function clearMyReview() {
    state.myReview = null;
    removeStore(STORAGE_KEY);
    setReviewButton("ОСТАВИТЬ ОТЗЫВ", false);
    const note = $("#reviewState");
    if (note) {
        note.hidden = true;
        note.classList.remove("is-done");
        note.textContent = "";
    }
    const form = $("#reviewForm");
    if (form) form.hidden = false;
    const already = $("#alreadyReview");
    if (already) already.hidden = true;
}

function resetForm() {
    state.rating = 0;
    const form = $("#reviewForm");
    if (form) {
        form.reset();
        form.hidden = false;
        $$("input, textarea", form).forEach((field) => field.removeAttribute("aria-invalid"));
    }
    setRating(0);
    const charCount = $("#charCount");
    if (charCount) charCount.textContent = "0 / 600";
    const error = $("#formError");
    if (error) error.textContent = "";
    $("#alreadyReview").hidden = true;
}

function openReviewModal() {
    if (state.myReview) {
        showAlreadyReview(state.myReview);
    } else {
        resetForm();
    }
    const modal = $("#reviewModal");
    modal.hidden = false;
    document.body.classList.add("is-locked");
    const target = state.myReview ? $(".modal__close") : $(".star", $("#starPicker"));
    if (target) target.focus();
}

function closeReviewModal() {
    const modal = $("#reviewModal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if ($("#gameOverlay").hidden) {
        document.body.classList.remove("is-locked");
    }
}

async function loadReviews() {
    const saved = normalizeReview(readStore(STORAGE_KEY));
    if (saved) applyMyReview(saved, false);
    setModeNote();

    try {
        const data = await store.load();
        state.reviews = Array.isArray(data && data.reviews) ? data.reviews : [];
        renderReviews(state.reviews);

        if (data && data.myReview) {
            applyMyReview(data.myReview, true);
        } else if (saved) {
            // Кэш говорил «отзыв есть», а источник его не знает — доверяем источнику.
            clearMyReview();
        }
    } catch (error) {
        renderReviews(state.reviews);
        const empty = $(".review-empty");
        if (empty) {
            empty.textContent =
                error.message || "Не удалось загрузить отзывы. Обновите страницу.";
        }
        console.warn("reviews:", error);
    }
}

/* --------------------------------------------------------------------------
   Game overlay
   -------------------------------------------------------------------------- */
/* Путь относительный, а не «/game/»: так игра открывается и на статическом
   хостинге в подпапке (GitHub Pages: user.github.io/repo/), и на своём домене. */
const GAME_URL = "game/index.html";
let loadingTimer = 0;
let readyPoll = 0;
let readyDeadline = 0;

function hideGameLoading() {
    window.clearTimeout(loadingTimer);
    window.clearTimeout(readyDeadline);
    window.clearInterval(readyPoll);
    const loading = $("#gameLoading");
    if (loading) loading.hidden = true;
}

/* Единая точка «игра поехала»: снимаем свой экран загрузки и запоминаем это,
   чтобы при повторном открытии он больше не появлялся. */
function markGameReady(reason) {
    if (state.gameLoaded) return;
    state.gameLoaded = true;
    if (reason) console.info("game ready:", reason);
    hideGameLoading();
}

/* Страница игры (pygbag) присылает «hq-game-ready», когда python запустил игру
   и поднял canvas. Только тогда убираем свой экран загрузки. А «hq-progress»
   переносит на наш экран настоящий процент скачивания рантайма. */
window.addEventListener("message", (event) => {
    const data = event.data;
    // python (game_main.py) шлёт короткую строку, шаблон pygbag — объект;
    // принимаем оба варианта, иначе оверлей так и остаётся на экране.
    if (data === "hq-game-ready") {
        markGameReady("postMessage:python");
        return;
    }
    if (!data || typeof data !== "object") return;
    if (data.type === "hq-game-ready") {
        markGameReady("postMessage:" + (data.source || "pygbag"));
        return;
    }
    if (data.type === "hq-progress") {
        setGameProgress(data.percent);
    }
});

/* Шкала на экране загрузки: до первого сообщения она «бежит» (неопределённость),
   после — заполняется по фактическому проценту из iframe. */
function setGameProgress(percent) {
    const fill = $(".game-loading__bar span");
    const note = $(".game-loading__note");
    const value = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    if (fill) {
        fill.style.animation = "none";
        fill.style.transform = "none";
        fill.style.width = Math.max(4, value) + "%";
    }
    if (note) {
        note.textContent = value >= 99
            ? "Запускаем игру…"
            : `Загрузка ${value}% · террариум собирается`;
    }
}

function resetGameProgress() {
    const fill = $(".game-loading__bar span");
    const note = $(".game-loading__note");
    if (fill) {
        fill.style.width = "";
        fill.style.animation = "";
    }
    if (note) note.textContent = "Перед первым запуском игра скачивается (~20 секунд)";
}

/* Страховка на случай, если «hq-game-ready» потеряется (игрок обновил
   родительскую страницу, браузер заблокировал postMessage и т. п.). Страница
   игры лежит на том же домене, поэтому в её DOM можно заглянуть напрямую.

   Ждать canvas.width > 1 бессмысленно: canvas создаётся внутри вложенного
   iframe pygbag и остаётся 1×1, пока python компилируется, — а заставка всё
   это время закрывает экран. Поэтому прячем свой экран загрузки, как только
   в игре появился <canvas>, докачался herpquest.tar.gz или сама игра скрыла
   свой #hq-boot. На чужом домене contentDocument бросит исключение — тогда
   остаёмся на postMessage. */
function gameFrameDoc() {
    const frame = $("#gameFrame");
    try {
        const doc = frame && frame.contentDocument;
        if (!doc) return null;
        const href = doc.location && doc.location.href;
        if (!href || href === "about:blank") return null;
        return doc;
    } catch (error) {
        return null;
    }
}

function findGameCanvas(doc) {
    if (!doc) return null;
    const own = doc.getElementById("canvas");
    if (own) return own;
    try {
        // pygbag поднимает python во вложенном #iframe — canvas там.
        const inner = doc.getElementById("iframe");
        const innerDoc = inner && inner.contentDocument;
        return innerDoc ? innerDoc.getElementById("canvas") : null;
    } catch (error) {
        return null;
    }
}

function archiveFetched(doc) {
    try {
        const entries = doc.defaultView.performance
            .getEntriesByType("resource") || [];
        return entries.some((entry) =>
            /herpquest\.tar\.gz/.test(entry.name) && entry.responseEnd > 0);
    } catch (error) {
        return false;
    }
}

function watchGameReady() {
    window.clearInterval(readyPoll);
    readyPoll = window.setInterval(() => {
        if (state.gameLoaded) return;
        const doc = gameFrameDoc();
        if (!doc) return;
        const boot = doc.getElementById("hq-boot");
        if (boot && boot.hidden) {
            markGameReady("hq-boot hidden");
            return;
        }
        if (findGameCanvas(doc)) {
            markGameReady("canvas");
            return;
        }
        if (archiveFetched(doc)) {
            markGameReady("archive");
        }
    }, 400);
}

function openGame() {
    const overlay = $("#gameOverlay");
    const frame = $("#gameFrame");
    overlay.hidden = false;
    document.body.classList.add("is-locked");

    // src выставляем один раз: повторная запись перезапустила бы python.
    if (!state.gameStarted) {
        state.gameStarted = true;
        resetGameProgress();
        frame.addEventListener("load", () => {
            // Документ игры загрузился, но python ещё поднимается — держим свой
            // оверлей с прогрессом, иначе игрок смотрит на чёрный canvas.
            window.clearTimeout(loadingTimer);
            loadingTimer = window.setTimeout(() => {
                const note = $(".game-loading__note");
                if (note) note.textContent = "Игра всё ещё загружается. Проверьте соединение.";
            }, 40000);
        }, { once: true });
        frame.src = frame.dataset.src || GAME_URL;
    }

    if (state.gameLoaded) {
        hideGameLoading();
        return;
    }
    watchGameReady();
    // Жёсткий предел: даже если ни сообщения, ни canvas, ни докачанного архива
    // нет, через 8 секунд показываем игру. Заставка не должна висеть вечно.
    window.clearTimeout(readyDeadline);
    readyDeadline = window.setTimeout(() => markGameReady("deadline"), 8000);
    const loading = $("#gameLoading");
    if (loading) loading.hidden = false;
}

function closeGame() {
    const overlay = $("#gameOverlay");
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    window.clearTimeout(loadingTimer);
    window.clearTimeout(readyDeadline);
    window.clearInterval(readyPoll);
    if ($("#reviewModal").hidden) {
        document.body.classList.remove("is-locked");
    }
}

/* --------------------------------------------------------------------------
   Review submission
   -------------------------------------------------------------------------- */
function setFormError(message) {
    const error = $("#formError");
    if (error) error.textContent = message || "";
}

function markInvalid(field, invalid) {
    if (!field) return;
    if (invalid) {
        field.setAttribute("aria-invalid", "true");
    } else {
        field.removeAttribute("aria-invalid");
    }
}

function fallbackReview(name, text) {
    return {
        rating: state.rating || 5,
        name,
        text,
        created_at: new Date().toISOString(),
    };
}

async function submitReview(event) {
    event.preventDefault();
    if (state.submitting || state.myReview) return;

    const nameField = $("#reviewName");
    const textField = $("#reviewText");
    const name = nameField.value.trim().replace(/\s+/g, " ");
    const text = textField.value.trim();

    setFormError("");
    markInvalid(nameField, false);
    markInvalid(textField, false);

    if (!state.rating) {
        setFormError("Поставьте оценку от 1 до 5.");
        $("#starPicker").focus();
        return;
    }
    if (name.length < 2 || name.length > 40) {
        markInvalid(nameField, true);
        setFormError("Имя должно быть от 2 до 40 символов.");
        nameField.focus();
        return;
    }
    if (text.length < 10 || text.length > 600) {
        markInvalid(textField, true);
        setFormError("Отзыв должен быть от 10 до 600 символов.");
        textField.focus();
        return;
    }

    const button = $("#submitReview");
    state.submitting = true;
    button.disabled = true;
    button.textContent = "ОТПРАВЛЯЕМ…";

    try {
        const review = await store.submit({ rating: state.rating, name, text });
        if (review) {
            state.reviews.unshift(review);
            renderReviews(state.reviews);
            applyMyReview(review, true);
        } else {
            await loadReviews();
        }
        closeReviewModal();
        const reviewsSection = $("#reviews");
        if (reviewsSection) {
            reviewsSection.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    } catch (error) {
        if (error.status === 409) {
            // Повторная попытка: показываем уже существующий отзыв.
            let existing = error.existing || null;
            if (!existing) {
                try {
                    existing = await store.findMine();
                } catch (findError) {
                    existing = null;
                }
            }
            const saved = state.myReview || normalizeReview(readStore(STORAGE_KEY)) ||
                fallbackReview(name, text);
            applyMyReview(existing || saved, true);
            closeReviewModal();
            const note = $("#reviewState");
            if (note) note.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
            setFormError(error.message || "Не удалось отправить отзыв.");
        }
    } finally {
        state.submitting = false;
        button.disabled = false;
        button.textContent = "ОТПРАВИТЬ ОТЗЫВ";
    }
}

/* --------------------------------------------------------------------------
   Wiring
   -------------------------------------------------------------------------- */
function init() {
    $("#playBtn").addEventListener("click", openGame);
    $("#reviewBtn").addEventListener("click", openReviewModal);
    $("#exitGameBtn").addEventListener("click", closeGame);
    $("#gameLoadingClose").addEventListener("click", closeGame);

    $$("[data-close='reviewModal']").forEach((node) => {
        node.addEventListener("click", closeReviewModal);
    });

    $$(".star", $("#starPicker")).forEach((star) => {
        star.addEventListener("click", () => setRating(star.dataset.value));
        star.addEventListener("keydown", (event) => {
            const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            const delta = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
            const next = Math.max(1, Math.min(5, state.rating + delta));
            setRating(next);
            const target = $(`.star[data-value="${next}"]`, $("#starPicker"));
            if (target) target.focus();
        });
    });

    const textField = $("#reviewText");
    textField.addEventListener("input", () => {
        $("#charCount").textContent = textField.value.length + " / 600";
        markInvalid(textField, false);
        setFormError("");
    });

    $("#reviewName").addEventListener("input", () => {
        markInvalid($("#reviewName"), false);
        setFormError("");
    });

    $("#reviewForm").addEventListener("submit", submitReview);

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (!$("#reviewModal").hidden) {
            closeReviewModal();
        } else if (!$("#gameOverlay").hidden) {
            closeGame();
        }
    });

    setRating(0);
    loadReviews();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
    init();
}
