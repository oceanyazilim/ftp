/**
 * Localization: English (source), Turkish, Russian.
 *
 * Two lookups, in order:
 *  1. typed keys (`nav.*`, `common.*`) in the dictionaries below;
 *  2. phrase catalogs (lib/i18n-phrases/*), keyed by the English source text.
 * Anything not found falls back to the English text, so a missing
 * translation never breaks the page. `{name}` placeholders are interpolated.
 */
import { PHRASES } from "./i18n-phrases";

export const LOCALES = {
  en: { label: "English", complete: true },
  tr: { label: "Türkçe", complete: true },
  ru: { label: "Русский", complete: true },
} as const;
export type Locale = keyof typeof LOCALES;

const en = {
  "nav.create": "Create a release",
  "nav.bulk": "Create multiple releases",
  "nav.overview": "Overview",
  "nav.catalog": "Catalog",
  "nav.catalog.all": "All releases",
  "nav.catalog.drafts": "Drafts",
  "nav.catalog.action": "Correction requested",
  "nav.catalog.artists": "Artists",
  "nav.catalog.labels": "Labels",
  "nav.analytics": "Statistics",
  "nav.analytics.streams": "Streams",
  "nav.analytics.daily": "Daily statistics",
  "nav.analytics.playlists": "Playlists & Charts",
  "nav.analytics.videos": "Video views",
  "nav.analytics.short": "Short-form videos",
  "nav.analytics.optimization": "Catalog optimization",
  "nav.promotion": "Promotion",
  "nav.promotion.campaigns": "Release campaigns",
  "nav.promotion.assets": "Promotional assets",
  "nav.finance": "Finance",
  "nav.finance.reports": "Financial reports",
  "nav.finance.statements": "Royalty statements",
  "nav.finance.splits": "Revenue splits",
  "nav.finance.import": "Import reports",
  "nav.legal": "Legal",
  "nav.legal.rights": "Rights Manager",
  "nav.legal.cases": "Rights cases",
  "nav.legal.documents": "Documents",
  "nav.deliveries": "Deliveries",
  "nav.deliveries.queue": "Delivery queue",
  "nav.deliveries.history": "Delivery history",
  "nav.deliveries.ack": "Partner acknowledgements",
  "nav.admin": "Administration",
  "nav.admin.users": "Users",
  "nav.admin.orgs": "Organizations",
  "nav.admin.permissions": "Permissions",
  "nav.admin.audit": "Audit logs",
  "nav.settings": "Settings",
  "nav.settings.profile": "Profile",
  "nav.settings.preferences": "Preferences",
  "nav.settings.partners": "Distribution partners",
  "nav.settings.sftp": "SFTP configuration",
  "nav.settings.rules": "Partner rules",
  "nav.settings.storage": "Storage",
  "nav.settings.security": "Security",
  "nav.settings.system": "System information",
  "common.signOut": "Sign out",
  "common.account": "Account",
  "common.notifications": "Notifications",
  "common.noNotifications": "No notifications",
  "common.markAllRead": "Mark all as read",
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.search": "Search",
};

type Dict = Partial<Record<keyof typeof en, string>>;

const tr: Dict = {
  "nav.create": "Bir yayın oluştur", "nav.bulk": "Birden fazla yayın oluştur", "nav.overview": "Genel bakış", "nav.catalog": "Katalog",
  "nav.catalog.all": "Tüm yayınlar", "nav.catalog.drafts": "Taslaklar", "nav.catalog.action": "Düzeltme talep edildi", "nav.catalog.artists": "Artists",
  "nav.catalog.labels": "Plak şirketleri", "nav.analytics": "İstatistikler", "nav.analytics.streams": "İstatistikler", "nav.analytics.daily": "Günlük istatistikler",
  "nav.analytics.playlists": "Çalma listeleri ve listeler", "nav.analytics.videos": "Video izlenmeleri", "nav.analytics.short": "Kısa videolar", "nav.analytics.optimization": "Katalog optimizasyonu",
  "nav.promotion": "Promosyon", "nav.promotion.campaigns": "Promosyon", "nav.promotion.assets": "Tanıtım materyalleri",
  "nav.finance": "Finans", "nav.finance.reports": "Finans", "nav.finance.statements": "Telif ekstreleri", "nav.finance.splits": "Gelir paylaşımları", "nav.finance.import": "Rapor içe aktar",
  "nav.legal": "Yasal", "nav.legal.rights": "Yasal", "nav.legal.cases": "Hak davaları", "nav.legal.documents": "Belgeler",
  "nav.deliveries": "Teslimatlar", "nav.deliveries.queue": "Teslimat kuyruğu", "nav.deliveries.history": "Teslimat geçmişi", "nav.deliveries.ack": "Partner onayları",
  "nav.admin": "Yönetim", "nav.admin.users": "Kullanıcılar", "nav.admin.orgs": "Organizasyonlar", "nav.admin.permissions": "İzinler", "nav.admin.audit": "Denetim kayıtları",
  "nav.settings": "Ayarlar", "nav.settings.profile": "Profil", "nav.settings.preferences": "Tercihler", "nav.settings.partners": "Dağıtım partnerleri",
  "nav.settings.sftp": "SFTP yapılandırması", "nav.settings.rules": "Partner kuralları", "nav.settings.storage": "Depolama", "nav.settings.security": "Güvenlik", "nav.settings.system": "Sistem bilgisi",
  "common.signOut": "Çıkış yap", "common.account": "Müşteri numarası", "common.notifications": "Bildirimler", "common.noNotifications": "Bildirim yok", "common.markAllRead": "Tümünü okundu işaretle",
  "common.save": "Kaydet", "common.cancel": "İptal", "common.search": "Ara",
};

const ru: Dict = {
  "nav.create": "Создать релиз", "nav.bulk": "Создать несколько релизов", "nav.overview": "Обзор", "nav.catalog": "Каталог",
  "nav.catalog.all": "Все релизы", "nav.catalog.drafts": "Черновики", "nav.catalog.action": "Требуется исправление", "nav.catalog.artists": "Артисты",
  "nav.catalog.labels": "Лейблы", "nav.analytics": "Статистика", "nav.analytics.streams": "Статистика", "nav.analytics.daily": "Ежедневная статистика",
  "nav.analytics.playlists": "Плейлисты и чарты", "nav.analytics.videos": "Просмотры видео", "nav.analytics.short": "Короткие видео", "nav.analytics.optimization": "Оптимизация каталога",
  "nav.promotion": "Продвижение", "nav.promotion.campaigns": "Продвижение", "nav.promotion.assets": "Промоматериалы",
  "nav.finance": "Финансы", "nav.finance.reports": "Финансы", "nav.finance.statements": "Отчёты о роялти", "nav.finance.splits": "Распределение доходов", "nav.finance.import": "Импорт отчётов",
  "nav.legal": "Юридическое", "nav.legal.rights": "Юридическое", "nav.legal.cases": "Дела о правах", "nav.legal.documents": "Документы",
  "nav.deliveries": "Поставки", "nav.deliveries.queue": "Очередь поставок", "nav.deliveries.history": "История поставок", "nav.deliveries.ack": "Подтверждения партнёра",
  "nav.admin": "Администрирование", "nav.admin.users": "Пользователи", "nav.admin.orgs": "Организации", "nav.admin.permissions": "Права доступа", "nav.admin.audit": "Журнал аудита",
  "nav.settings": "Настройки", "nav.settings.profile": "Профиль", "nav.settings.preferences": "Предпочтения", "nav.settings.partners": "Партнёры по дистрибуции",
  "nav.settings.sftp": "Настройка SFTP", "nav.settings.rules": "Правила партнёра", "nav.settings.storage": "Хранилище", "nav.settings.security": "Безопасность", "nav.settings.system": "О системе",
  "common.signOut": "Выйти", "common.account": "Номер клиента", "common.notifications": "Уведомления", "common.noNotifications": "Нет уведомлений", "common.markAllRead": "Отметить все как прочитанные",
  "common.save": "Сохранить", "common.cancel": "Отмена", "common.search": "Поиск",
};

const dicts: Record<Locale, Dict> = { en, tr, ru };
export type MessageKey = keyof typeof en;

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export function normalizeLocale(locale: string | null | undefined): Locale {
  return locale && locale in LOCALES ? (locale as Locale) : "en";
}

export function translator(locale: string): Translate {
  const l = normalizeLocale(locale);
  const d = dicts[l] as Record<string, string | undefined>;
  const base = en as Record<string, string>;
  const phrases = l === "en" ? undefined : PHRASES[l];
  return (key, vars) => {
    let s = d[key] ?? phrases?.[key] ?? base[key] ?? key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
    return s;
  };
}
