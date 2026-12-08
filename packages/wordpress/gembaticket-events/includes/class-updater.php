<?php
defined('ABSPATH') || exit;

/**
 * Updates for copies downloaded from gembaticket.com. The plugin header's Update URI makes WordPress ask this filter
 * (and never WordPress.org, where someone else could take the same slug) whether a new version exists. The manifest
 * names a versioned zip on gembaticket.com; nothing else is accepted. Checked when WordPress checks for updates
 * (about twice a day), cached 12 hours.
 */
final class GembaTicket_Events_Updater
{
    private const MANIFEST = 'https://gembaticket.com/downloads/gembaticket-events.json';
    private const PACKAGE_PREFIX = 'https://gembaticket.com/downloads/gembaticket-events-';

    public static function init(): void
    {
        add_filter('update_plugins_gembaticket.com', [self::class, 'check'], 10, 3);
        add_filter('pre_set_site_transient_update_plugins', [self::class, 'guard']);
    }

    /**
     * Defence in depth: WordPress.org already ignores plugins with a foreign Update URI, but should any other source
     * ever offer this plugin an "update", it is dropped unless its package is ours — and ours is offered instead.
     */
    public static function guard($t)
    {
        if (!is_object($t)) {
            return $t;
        }
        $file = plugin_basename(GEMBATICKET_EVENTS_FILE);
        $foreign = false;
        foreach (['response', 'no_update'] as $k) {
            if (isset($t->{$k}) && is_array($t->{$k}) && isset($t->{$k}[$file]) && !self::ours((string) (((array) $t->{$k}[$file])['package'] ?? ''))) {
                unset($t->{$k}[$file]);
                $foreign = true;
            }
        }
        if ($foreign) {
            $u = self::check(false, [], $file);
            if (is_array($u) && version_compare($u['version'], GEMBATICKET_EVENTS_VERSION, '>')) {
                $t->response[$file] = (object) ($u + ['new_version' => $u['version'], 'plugin' => $file, 'id' => self::MANIFEST]);
            }
        }
        return $t;
    }

    private static function ours(string $package): bool
    {
        return $package === '' || (bool) preg_match('#^' . preg_quote(self::PACKAGE_PREFIX, '#') . '\d+\.\d+\.\d+\.zip$#D', $package);
    }

    /** @return array|false */
    public static function check($update, $plugin_data, $plugin_file)
    {
        if ($plugin_file !== plugin_basename(GEMBATICKET_EVENTS_FILE)) {
            return $update;
        }
        $m = get_site_transient('gembaticket_events_update');
        if (!is_array($m)) {
            $m = [];
            $res = wp_remote_get(self::MANIFEST, ['timeout' => 5, 'headers' => ['Accept' => 'application/json']]);
            if (!is_wp_error($res) && 200 === (int) wp_remote_retrieve_response_code($res)) {
                $j = json_decode((string) wp_remote_retrieve_body($res), true);
                $m = is_array($j) ? $j : [];
            }
            set_site_transient('gembaticket_events_update', $m, $m ? 12 * HOUR_IN_SECONDS : HOUR_IN_SECONDS);
        }
        $version = (string) ($m['version'] ?? '');
        $package = (string) ($m['package'] ?? '');
        if (!preg_match('/^\d+\.\d+\.\d+$/D', $version) || $package === '' || !self::ours($package)) {
            return $update;
        }
        return [
            'slug' => 'gembaticket-events',
            'version' => $version,
            'url' => 'https://docs.gembaticket.com/sdks',
            'package' => $package,
            'requires' => (string) ($m['requires'] ?? ''),
            'requires_php' => (string) ($m['requires_php'] ?? ''),
            'tested' => (string) ($m['tested'] ?? ''),
        ];
    }
}
