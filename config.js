"use strict";

/* Настройки облачных отзывов (Supabase).
 *
 * Куда вставить ключи: Supabase → Project Settings → API (или Connect) →
 *   "Project URL"          → SUPABASE_URL      (вида https://abcdefghijk.supabase.co)
 *   "publishable key"      → SUPABASE_ANON_KEY (начинается с sb_publishable_…)
 *
 * ВАЖНО: SUPABASE_URL — это адрес ПРОЕКТА (https://<project-ref>.supabase.co),
 * а не адрес сайта https://supabase.co. С адресом сайта все запросы уходят в
 * 404, поэтому лендинг такой конфиг не принимает и остаётся в локальном режиме.
 *
 * publishable-ключ публичный по замыслу Supabase: он лежит в браузере у всех,
 * кто открыл сайт, и работает от роли anon. Доступ ограничивают политики RLS
 * из supabase_setup.sql — поэтому обязательно выполните этот файл в SQL Editor,
 * иначе таблица либо недоступна, либо открыта на запись всем подряд.
 *
 * Пустые строки = локальный режим: отзывы сохраняются в localStorage и видны
 * только на этом устройстве. Значения отсюда попадают в dist_web/config.js на
 * этапе сборки (python build_static.py), пересборка их не стирает.
 *
 * DOWNLOAD_WINDOWS / DOWNLOAD_ANDROID — откуда лендинг отдаёт сборки игры.
 *   - абсолютные ссылки (по умолчанию) — файлы лежат в GitHub Releases, сайт
 *     их не хранит и весит меньше мегабайта;
 *   - относительные пути (downloads/HerpQuest_Setup.exe) — файлы лежат в
 *     dist_web/downloads/, но build_static.py такую папку больше не создаёт.
 *
 * Адрес релиза: https://github.com/<owner>/<repo>/releases/download/<tag>/<file>
 * Страница релиза: https://github.com/Maksim-M-glitch/herpquest/releases/tag/1.0-beta
 */
window.HERPQUEST_CONFIG = {
    SUPABASE_URL: "https://fbseelggftlrmqejjbnf.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_8ivGM4FqDWEiERG2-qd5xw_BngB5gRx",
    SUPABASE_TABLE: "reviews",
    REVIEWS_LIMIT: 60,
    DOWNLOAD_WINDOWS:
        "https://github.com/Maksim-M-glitch/herpquest/releases/download/1.0-beta/HerpQuest_Setup.exe",
    DOWNLOAD_ANDROID:
        "https://github.com/Maksim-M-glitch/herpquest/releases/download/1.0-beta/HerpQuest.apk",
};

