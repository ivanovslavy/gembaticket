<?php
defined('ABSPATH') || exit;

/**
 * Server-side rendering of the event cards (shortcode and block). The API answer is cached in a transient
 * (Settings → cache minutes); every value is escaped on output. A failure shows nothing to visitors and a short
 * notice to administrators.
 */
final class GembaTicket_Events_Render
{
    private const T = [
        'en' => ['buy' => 'Tickets', 'from' => 'from', 'sold' => 'Sold out', 'none' => 'No upcoming events.', 'by' => 'Tickets: GembaTicket', 'free' => 'Free'],
        'bg' => ['buy' => 'Билети', 'from' => 'от', 'sold' => 'Изчерпани', 'none' => 'Няма предстоящи събития.', 'by' => 'Билети: GembaTicket', 'free' => 'Безплатно'],
        'es' => ['buy' => 'Entradas', 'from' => 'desde', 'sold' => 'Agotado', 'none' => 'No hay próximos eventos.', 'by' => 'Entradas: GembaTicket', 'free' => 'Gratis'],
    ];
    private const FILTERS = ['country', 'city', 'segment', 'genre', 'sub_genre', 'from', 'to', 'q', 'organizer', 'sort'];

    public static function shortcode($atts): string
    {
        $atts = shortcode_atts(array_fill_keys(array_merge(self::FILTERS, ['limit', 'lang', 'theme']), ''), is_array($atts) ? $atts : [], 'gembaticket_events');
        return self::render($atts);
    }

    public static function block(array $attributes): string
    {
        $map = ['country' => 'country', 'city' => 'city', 'segment' => 'segment', 'genre' => 'genre', 'limit' => 'limit', 'lang' => 'lang', 'theme' => 'theme'];
        $atts = [];
        foreach ($map as $from => $to) {
            $atts[$to] = isset($attributes[$from]) ? (string) $attributes[$from] : '';
        }
        return self::render($atts);
    }

    public static function render(array $atts): string
    {
        $o = GembaTicket_Events_Settings::get();
        if ($o['key'] === '') {
            return self::notice(__('GembaTicket Events: add your public key in Settings → GembaTicket.', 'gembaticket-events'));
        }
        $lang = self::lang($atts['lang'] ?? '', $o['lang']);
        $theme = in_array($atts['theme'] ?? '', ['light', 'dark', 'auto'], true) ? $atts['theme'] : $o['theme'];
        $params = ['lang' => $lang, 'limit' => max(1, min(48, (int) (($atts['limit'] ?? '') !== '' ? $atts['limit'] : 6)))];
        foreach (self::FILTERS as $f) {
            $v = isset($atts[$f]) ? sanitize_text_field((string) $atts[$f]) : '';
            if ($v !== '') {
                $params[$f === 'sub_genre' ? 'subGenre' : $f] = substr($v, 0, 120);
            }
        }
        ksort($params);
        $cacheKey = 'gtev_' . md5($o['key'] . '|' . wp_json_encode($params));
        $page = get_transient($cacheKey);
        if (!is_array($page)) {
            $page = GembaTicket_Events_Api::events($o['key'], $params);
            if (is_wp_error($page)) {
                $code = $page->get_error_code();
                return self::notice(sprintf(
                    /* translators: %s: error code */
                    __('GembaTicket Events could not load events (%s). Check the key and its allowed domains.', 'gembaticket-events'),
                    $code
                ));
            }
            set_transient($cacheKey, $page, (int) $o['cache_minutes'] * MINUTE_IN_SECONDS);
            self::remember($cacheKey);
        }
        wp_enqueue_style('gembaticket-events');
        return self::html($page['data'] ?? [], $lang, $theme);
    }

    private static function html(array $events, string $lang, string $theme): string
    {
        $t = self::T[$lang];
        $out = '<div class="gembaticket-events gtev-theme-' . esc_attr($theme) . '" lang="' . esc_attr($lang) . '">';
        if (!$events) {
            $out .= '<p class="gtev-none">' . esc_html($t['none']) . '</p>';
        } else {
            $out .= '<ul class="gtev-list">';
            foreach ($events as $e) {
                $out .= self::card($e, $lang, $t);
            }
            $out .= '</ul>';
        }
        $home = 'https://gembaticket.com/' . ($lang === 'en' ? '' : $lang);
        $out .= '<p class="gtev-by"><a href="' . esc_url($home) . '" target="_blank" rel="noopener">' . esc_html($t['by']) . '</a></p></div>';
        return $out;
    }

    private static function card(array $e, string $lang, array $t): string
    {
        $img = $e['images'][0]['url'] ?? '';
        $place = implode(', ', array_filter([$e['location']['venue'] ?? '', $e['location']['city']['name'] ?? '']));
        $tz = $e['location']['timezone'] ?? 'UTC';
        try { $when = wp_date(get_option('date_format') . ' ' . get_option('time_format'), strtotime((string) $e['startsAt']), new \DateTimeZone($tz)); }
        catch (\Throwable) { $when = substr((string) $e['startsAt'], 0, 10); }
        $open = false;
        foreach ($e['ticketTypes'] ?? [] as $tt) { if (!empty($tt['onSale'])) { $open = true; } }
        $pr = $e['priceRange'] ?? null;
        $price = $open && $pr ? ((float) $pr['min'] == 0.0 ? $t['free'] : $t['from'] . ' ' . self::money((string) $pr['min'], (string) $pr['currency'], $lang)) : ($open ? '' : $t['sold']);
        $buy = (string) ($e['buyUrl'] ?? '');
        $h = '<li class="gtev-card">';
        if ($img !== '' && str_starts_with($img, 'https://')) {
            $h .= '<div class="gtev-img"><img src="' . esc_url($img) . '" alt="" loading="lazy" decoding="async"></div>';
        }
        $h .= '<div class="gtev-body"><div class="gtev-when">' . esc_html($when) . '</div><h3 class="gtev-name">' . esc_html((string) $e['name']) . '</h3>';
        if ($place !== '') { $h .= '<div class="gtev-where">' . esc_html($place) . '</div>'; }
        $h .= '<div class="gtev-row"><span class="gtev-price">' . esc_html($price) . '</span>';
        if (str_starts_with($buy, 'https://gembaticket.com/')) {
            $h .= '<a class="gtev-buy" href="' . esc_url($buy) . '" target="_blank" rel="noopener" aria-label="' . esc_attr($t['buy'] . ': ' . $e['name']) . '">' . esc_html($t['buy']) . '</a>';
        }
        return $h . '</div></div></li>';
    }

    private static function money(string $amount, string $cur, string $lang): string
    {
        if (class_exists('NumberFormatter')) {
            $f = new \NumberFormatter(['bg' => 'bg_BG', 'es' => 'es_ES'][$lang] ?? 'en_GB', \NumberFormatter::CURRENCY);
            $s = $f->formatCurrency((float) $amount, $cur);
            if ($s !== false) { return $s; }
        }
        return number_format((float) $amount, 2, $lang === 'en' ? '.' : ',', $lang === 'en' ? ',' : ' ') . ' ' . ($cur === 'EUR' ? '€' : $cur);
    }

    private static function lang(string $want, string $setting): string
    {
        $l = $want !== '' ? $want : $setting;
        if ($l === 'auto' || !isset(self::T[$l])) { $l = substr((string) get_locale(), 0, 2); }
        return isset(self::T[$l]) ? $l : 'en';
    }

    private static function notice(string $text): string
    {
        return current_user_can('manage_options') ? '<p class="gtev-notice"><em>' . esc_html($text) . '</em></p>' : '';
    }

    /** The cache keys are listed, so a settings change or uninstall removes every one of them. */
    private static function remember(string $key): void
    {
        $keys = get_option('gembaticket_events_cache_keys', []);
        $keys = is_array($keys) ? $keys : [];
        if (!in_array($key, $keys, true)) { $keys[] = $key; update_option('gembaticket_events_cache_keys', array_slice($keys, -500), false); }
    }

    public static function flush(): void
    {
        foreach ((array) get_option('gembaticket_events_cache_keys', []) as $k) { delete_transient((string) $k); }
        delete_option('gembaticket_events_cache_keys');
    }
}
