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
    /**
     * 1.3.1 (security audit, 15.12.2026): every update package is signed with an OFFLINE Ed25519 key (it never sits on a
     * server). Before WordPress installs a package, its SHA-256 and version are checked against this public key — a
     * changed manifest or zip on the web server alone can no longer push code to the sites running this plugin.
     */
    private const SIGNING_KEY = 'uIhDp5ehBKJQfNNU/k26Wk862713f6jNxBQBIFludj8=';

    public static function init(): void
    {
        add_filter('update_plugins_gembaticket.com', [self::class, 'check'], 10, 3);
        add_filter('upgrader_pre_download', [self::class, 'verify'], 10, 4);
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

    /** The text the release key signs: plugin, version and the package's SHA-256 (no reuse of an old signature). */
    private static function signed(string $version, string $sha256): string
    {
        return 'gembaticket-events|' . $version . '|' . $sha256;
    }

    /**
     * Before WordPress installs an update of THIS plugin from gembaticket.com: download it ourselves, check the SHA-256 and
     * the Ed25519 signature from the manifest, and hand WordPress the checked file. Anything else → the update is refused.
     *
     * @return mixed
     */
    public static function verify($reply, $package, $upgrader = null, $hook_extra = [])
    {
        if ($reply !== false || !is_string($package) || $package === '' || !self::ours($package)) {
            return $reply;
        }
        $fail = static function (string $why) { return new WP_Error('gembaticket_events_unsigned', 'GembaTicket Events: the update was not installed — ' . $why); };
        delete_site_transient('gembaticket_events_update');
        $res = wp_remote_get(self::MANIFEST, ['timeout' => 10, 'headers' => ['Accept' => 'application/json']]);
        $m = (!is_wp_error($res) && 200 === (int) wp_remote_retrieve_response_code($res)) ? json_decode((string) wp_remote_retrieve_body($res), true) : null;
        if (!is_array($m)) {
            return $fail('the update information could not be read.');
        }
        $version = (string) ($m['version'] ?? '');
        $sha = (string) ($m['sha256'] ?? '');
        $sig = base64_decode((string) ($m['signature'] ?? ''), true);
        if (!preg_match('/^\d+\.\d+\.\d+$/D', $version) || $package !== self::PACKAGE_PREFIX . $version . '.zip' || !preg_match('/^[0-9a-f]{64}$/D', $sha) || $sig === false || strlen($sig) !== 64) {
            return $fail('the update information is not consistent.');
        }
        if (!function_exists('sodium_crypto_sign_verify_detached') || !sodium_crypto_sign_verify_detached($sig, self::signed($version, $sha), (string) base64_decode(self::SIGNING_KEY, true))) {
            return $fail('its signature is not valid.');
        }
        if (!function_exists('download_url')) {
            require_once ABSPATH . 'wp-admin/includes/file.php';
        }
        $file = download_url($package, 300);
        if (is_wp_error($file)) {
            return $file;
        }
        if (!hash_equals($sha, (string) hash_file('sha256', $file))) {
            @unlink($file);
            return $fail('the downloaded package does not match its signature.');
        }
        return $file;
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
        if (!preg_match('/^\d+\.\d+\.\d+$/D', $version) || $package === '' || !self::ours($package)
            || $package !== self::PACKAGE_PREFIX . $version . '.zip'
            || !preg_match('/^[0-9a-f]{64}$/D', (string) ($m['sha256'] ?? '')) || !is_string($m['signature'] ?? null)) {
            return $update; // an unsigned or inconsistent manifest is never offered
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
