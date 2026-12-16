<?php
defined('ABSPATH') || exit;

/**
 * Server-side rendering of the event cards (shortcode and block). Every value is escaped on output. A failure shows
 * nothing to visitors and a short notice to administrators.
 *
 * Cache (transients): the answer for Settings → cache minutes; the last good answer for 6 hours, shown when the API
 * cannot be reached; an error for 1 minute (or Retry-After, at most 15), so a down or limiting API is asked at most
 * once a minute per list instead of on every page view; while one request refreshes a list, others show the last
 * good copy. A settings change starts a new cache generation, so no answer made with an old key is shown again.
 */
final class GembaTicket_Events_Render
{
    private const T = [
        'en' => ['test' => 'TEST', 'buy' => 'Tickets', 'from' => 'from', 'sold' => 'Sold out', 'soon' => 'On sale soon', 'closed' => 'Sales closed', 'ended' => 'Ended', 'canceled' => 'Canceled', 'none' => 'No upcoming events.', 'by' => 'Tickets: GembaTicket', 'free' => 'Free'],
        'bg' => ['test' => 'ТЕСТ', 'buy' => 'Билети', 'from' => 'от', 'sold' => 'Изчерпани', 'soon' => 'Скоро в продажба', 'closed' => 'Продажбата е затворена', 'ended' => 'Приключило', 'canceled' => 'Отменено', 'none' => 'Няма предстоящи събития.', 'by' => 'Билети: GembaTicket', 'free' => 'Безплатно'],
        'es' => ['test' => 'PRUEBA', 'buy' => 'Entradas', 'from' => 'desde', 'sold' => 'Agotado', 'soon' => 'Pronto a la venta', 'closed' => 'Venta cerrada', 'ended' => 'Finalizado', 'canceled' => 'Cancelado', 'none' => 'No hay próximos eventos.', 'by' => 'Entradas: GembaTicket', 'free' => 'Gratis'],
    ];
    private const FILTERS = ['country', 'city', 'segment', 'genre', 'sub_genre', 'from', 'to', 'q', 'organizer', 'sort'];
    private const GEN = 'gembaticket_events_cache_gen';
    private const STALE_SECONDS = 6 * HOUR_IN_SECONDS;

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
        $page = self::load($o, $params);
        if (is_wp_error($page)) {
            return self::notice(sprintf(
                /* translators: %s: error code */
                __('GembaTicket Events could not load events (%s). Check the public key in Settings → GembaTicket.', 'gembaticket-events'),
                $page->get_error_code()
            ));
        }
        wp_enqueue_style('gembaticket-events');
        return self::html($page['data'] ?? [], $lang, $theme);
    }

    /** The cached answer, a fresh one, or the last good one when the API fails. @return array|\WP_Error */
    private static function load(array $o, array $params)
    {
        $id = md5(self::generation() . '|' . $o['key'] . '|' . wp_json_encode($params));
        $page = get_transient('gtev_' . $id);
        if (is_array($page)) {
            return $page;
        }
        $stale = get_transient('gtevs_' . $id);
        $error = get_transient('gteve_' . $id);
        if ($error === false && !(is_array($stale) && get_transient('gtevl_' . $id))) {
            if (is_array($stale)) {
                set_transient('gtevl_' . $id, 1, 30); // others keep showing the last good copy meanwhile
            }
            $res = GembaTicket_Events_Api::events($o['key'], $params);
            if (!is_wp_error($res)) {
                set_transient('gtev_' . $id, $res, (int) $o['cache_minutes'] * MINUTE_IN_SECONDS);
                set_transient('gtevs_' . $id, $res, self::STALE_SECONDS);
                delete_transient('gtevl_' . $id);
                return $res;
            }
            $data = $res->get_error_data();
            $retry = is_array($data) ? (int) ($data['retry_after'] ?? 0) : 0;
            $error = $res->get_error_code();
            set_transient('gteve_' . $id, $error, max(MINUTE_IN_SECONDS, min($retry, 15 * MINUTE_IN_SECONDS)));
            delete_transient('gtevl_' . $id);
        }
        if (is_array($stale)) {
            return $stale;
        }
        return new \WP_Error(is_string($error) && $error !== '' ? $error : 'unavailable');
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
                if (is_array($e)) {
                    $out .= self::card($e, $lang, $t);
                }
            }
            $out .= '</ul>';
        }
        $home = 'https://gembaticket.com/' . ($lang === 'en' ? '' : $lang);
        $out .= '<p class="gtev-by"><a href="' . esc_url($home) . '" target="_blank" rel="noopener">' . esc_html($t['by']) . '</a></p></div>';
        return $out;
    }

    /**
     * The price line from the ticket types that are on sale now (not priceRange, which covers every type), and when
     * none is on sale, why: not yet on sale, sold out, sales closed, ended or canceled.
     */
    public static function price_line(array $e, string $lang): string
    {
        $t = self::T[$lang] ?? self::T['en'];
        $types = is_array($e['ticketTypes'] ?? null) ? $e['ticketTypes'] : [];
        $min = null; $max = 0.0; $cur = 'EUR';
        foreach ($types as $tt) {
            if (!empty($tt['onSale'])) {
                $a = (float) ($tt['price']['amount'] ?? 0);
                if ($min === null || $a < $min) { $min = $a; $cur = (string) ($tt['price']['currency'] ?? 'EUR'); }
                $max = max($max, $a);
            }
        }
        if ($min !== null) {
            if ($max == 0.0) { return $t['free']; }
            $m = self::money(number_format($min, 2, '.', ''), $cur, $lang);
            return $min == $max ? $m : $t['from'] . ' ' . $m;
        }
        $status = (string) ($e['status'] ?? 'active');
        if ($status === 'canceled') { return $t['canceled']; }
        if ($status === 'ended') { return $t['ended']; }
        if (!$types) { return ''; }
        $now = time(); $left = false; $soon = false;
        foreach ($types as $tt) {
            $avail = (int) ($tt['available'] ?? 0) > 0;
            $left = $left || $avail;
            $starts = !empty($tt['saleStartsAt']) ? strtotime((string) $tt['saleStartsAt']) : false;
            $soon = $soon || ($avail && $starts !== false && $starts > $now);
        }
        return $soon ? $t['soon'] : (!$left ? $t['sold'] : $t['closed']);
    }

    private static function card(array $e, string $lang, array $t): string
    {
        $img = (string) ($e['images'][0]['url'] ?? '');
        $place = implode(', ', array_filter([(string) ($e['location']['venue'] ?? ''), (string) ($e['location']['city']['name'] ?? '')]));
        $tz = $e['location']['timezone'] ?? 'UTC';
        try { $when = wp_date(get_option('date_format') . ' ' . get_option('time_format'), strtotime((string) ($e['startsAt'] ?? '')), new \DateTimeZone((string) $tz)); }
        catch (\Throwable) { $when = substr((string) ($e['startsAt'] ?? ''), 0, 10); }
        $price = self::price_line($e, $lang);
        $buy = (string) ($e['buyUrl'] ?? '');
        $name = (string) ($e['name'] ?? '');
        $h = '<li class="gtev-card">';
        if ($img !== '' && str_starts_with($img, 'https://')) {
            $h .= '<div class="gtev-img"><img src="' . esc_url($img) . '" alt="" loading="lazy" decoding="async"></div>';
        }
        // 1.4.0: a TEST event (Catalog API `mode`, only test keys receive one) is marked, so it is never taken for a real one
        $test = ($e['mode'] ?? '') === 'test' || !empty($e['test']);
        $h .= '<div class="gtev-body"><div class="gtev-when">' . ($test ? '<span class="gtev-test">' . esc_html($t['test']) . '</span> ' : '') . esc_html((string) $when) . '</div><h3 class="gtev-name">' . esc_html($name) . '</h3>';
        if ($place !== '') { $h .= '<div class="gtev-where">' . esc_html($place) . '</div>'; }
        // 1.3.0: the performers the organizer set for the event (Catalog API `performers`, since 15.12.2026)
        $who = [];
        foreach ((array) ($e['performers'] ?? []) as $p) {
            if (is_array($p) && isset($p['name']) && is_string($p['name']) && trim($p['name']) !== '') { $who[] = trim($p['name']); }
        }
        if ($who) { $h .= '<div class="gtev-who">' . esc_html(implode(', ', array_slice($who, 0, 5))) . '</div>'; }
        $h .= '<div class="gtev-row"><span class="gtev-price">' . esc_html($price) . '</span>';
        if (str_starts_with($buy, 'https://gembaticket.com/')) {
            $h .= '<a class="gtev-buy" href="' . esc_url($buy) . '" target="_blank" rel="noopener" aria-label="' . esc_attr($t['buy'] . ': ' . $name) . '">' . esc_html($t['buy']) . '</a>';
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

    private static function generation(): int
    {
        return max(1, (int) get_option(self::GEN, 1));
    }

    /** A settings change: every cached answer (made with the old key or settings) is left to expire unused. */
    public static function flush(): void
    {
        update_option(self::GEN, self::generation() + 1, true);
        $old = get_option('gembaticket_events_cache_keys'); // the 1.0.x list of cache keys is no longer used
        if (is_array($old)) {
            foreach ($old as $k) { delete_transient((string) $k); }
            delete_option('gembaticket_events_cache_keys');
        }
    }
}
