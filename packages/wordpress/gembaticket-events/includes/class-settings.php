<?php
defined('ABSPATH') || exit;

/** Settings → GembaTicket: the public key, the default language and theme, the cache time. */
final class GembaTicket_Events_Settings
{
    public const OPTION = 'gembaticket_events';

    public static function get(): array
    {
        $o = get_option(self::OPTION, []);
        return wp_parse_args(is_array($o) ? $o : [], ['key' => '', 'lang' => 'auto', 'theme' => 'auto', 'cache_minutes' => 5]);
    }

    public static function menu(): void
    {
        add_options_page(__('GembaTicket Events', 'gembaticket-events'), 'GembaTicket', 'manage_options', 'gembaticket-events', [self::class, 'page']);
    }

    public static function register(): void
    {
        register_setting('gembaticket_events', self::OPTION, ['type' => 'array', 'sanitize_callback' => [self::class, 'sanitize'], 'default' => []]);
    }

    public static function sanitize($in): array
    {
        $in = is_array($in) ? $in : [];
        $key = trim((string) ($in['key'] ?? ''));
        if ($key !== '' && !preg_match('/^gt_pub_(live|test)_[0-9A-Za-z]{32}$/', $key)) {
            add_settings_error(self::OPTION, 'key', __('That is not a GembaTicket public key (gt_pub_live_… or gt_pub_test_…).', 'gembaticket-events'));
            $key = self::get()['key'];
        }
        $lang = in_array($in['lang'] ?? '', ['auto', 'en', 'bg', 'es'], true) ? $in['lang'] : 'auto';
        $theme = in_array($in['theme'] ?? '', ['auto', 'light', 'dark'], true) ? $in['theme'] : 'auto';
        $minutes = max(1, min(60, (int) ($in['cache_minutes'] ?? 5)));
        GembaTicket_Events_Render::flush();
        return ['key' => $key, 'lang' => $lang, 'theme' => $theme, 'cache_minutes' => $minutes];
    }

    public static function page(): void
    {
        if (!current_user_can('manage_options')) {
            return;
        }
        $o = self::get();
        ?>
        <div class="wrap">
            <h1><?php esc_html_e('GembaTicket Events', 'gembaticket-events'); ?></h1>
            <p><?php echo wp_kses_post(sprintf(
                /* translators: %s: dashboard URL */
                __('Create a free public key in the GembaTicket dashboard under <a href="%s" target="_blank" rel="noopener">Partner &amp; API keys</a>. The plugin calls the API from this server, not from the visitor’s browser, so the key’s list of domains does not apply here; a public key allows 10 000 calls a day from one server, and the cache keeps the plugin far below that. Test keys show sample events only.', 'gembaticket-events'),
                'https://dashboard.gembaticket.com/partner'
            )); ?></p>
            <form method="post" action="options.php">
                <?php settings_fields('gembaticket_events'); ?>
                <table class="form-table" role="presentation">
                    <tr><th scope="row"><label for="gt-key"><?php esc_html_e('Public key', 'gembaticket-events'); ?></label></th>
                        <td><input id="gt-key" class="regular-text code" name="<?php echo esc_attr(self::OPTION); ?>[key]" value="<?php echo esc_attr($o['key']); ?>" placeholder="gt_pub_live_…" autocomplete="off"></td></tr>
                    <tr><th scope="row"><label for="gt-lang"><?php esc_html_e('Language', 'gembaticket-events'); ?></label></th>
                        <td><select id="gt-lang" name="<?php echo esc_attr(self::OPTION); ?>[lang]">
                            <?php foreach (['auto' => __('Site language', 'gembaticket-events'), 'en' => 'English', 'bg' => 'Български', 'es' => 'Español'] as $v => $l) : ?>
                                <option value="<?php echo esc_attr($v); ?>" <?php selected($o['lang'], $v); ?>><?php echo esc_html($l); ?></option>
                            <?php endforeach; ?></select></td></tr>
                    <tr><th scope="row"><label for="gt-theme"><?php esc_html_e('Theme', 'gembaticket-events'); ?></label></th>
                        <td><select id="gt-theme" name="<?php echo esc_attr(self::OPTION); ?>[theme]">
                            <?php foreach (['auto' => __('Follow the visitor', 'gembaticket-events'), 'light' => __('Light', 'gembaticket-events'), 'dark' => __('Dark', 'gembaticket-events')] as $v => $l) : ?>
                                <option value="<?php echo esc_attr($v); ?>" <?php selected($o['theme'], $v); ?>><?php echo esc_html($l); ?></option>
                            <?php endforeach; ?></select></td></tr>
                    <tr><th scope="row"><label for="gt-cache"><?php esc_html_e('Cache (minutes)', 'gembaticket-events'); ?></label></th>
                        <td><input id="gt-cache" type="number" min="1" max="60" name="<?php echo esc_attr(self::OPTION); ?>[cache_minutes]" value="<?php echo esc_attr((string) $o['cache_minutes']); ?>"></td></tr>
                </table>
                <?php submit_button(); ?>
            </form>
            <h2><?php esc_html_e('Use', 'gembaticket-events'); ?></h2>
            <p><code>[gembaticket_events country="BG" city="varna" segment="music" limit="6"]</code> — <?php esc_html_e('or the “GembaTicket events” block. Filters: country, city, segment, genre, sub_genre, from, to, q, limit, lang, theme.', 'gembaticket-events'); ?></p>
        </div>
        <?php
    }
}
