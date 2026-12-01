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
 */
window.HERPQUEST_CONFIG = {
    SUPABASE_URL: "https://fbseelggftlrmqejjbnf.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_8ivGM4FqDWEiERG2-qd5xw_BngB5gRx",
    SUPABASE_TABLE: "reviews",
    REVIEWS_LIMIT: 60,
};

