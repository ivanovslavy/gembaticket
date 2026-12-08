<?php
/**
 * Plugin Name:       GembaTicket Events
 * Plugin URI:        https://docs.gembaticket.com/sdks
 * Description:       Show GembaTicket events on your site — a shortcode and a block, rendered on the server and cached, with a buy link that carries your partner code.
 * Version:           1.2.0
 * Requires at least: 6.0
 * Requires PHP:      8.1
 * Author:            GEMBA EOOD
 * Author URI:        https://gembaticket.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       gembaticket-events
 * Update URI:        https://gembaticket.com/downloads/gembaticket-events.json
 */

defined('ABSPATH') || exit;

define('GEMBATICKET_EVENTS_VERSION', '1.2.0');
define('GEMBATICKET_EVENTS_FILE', __FILE__);

require_once __DIR__ . '/includes/class-api.php';
require_once __DIR__ . '/includes/class-render.php';
require_once __DIR__ . '/includes/class-settings.php';
// Copies downloaded from gembaticket.com update from there (Update URI above), never from a same-named plugin elsewhere.
if (is_readable(__DIR__ . '/includes/class-updater.php')) { require_once __DIR__ . '/includes/class-updater.php'; GembaTicket_Events_Updater::init(); } // self-hosted-only

add_action('init', static function (): void {
    add_shortcode('gembaticket_events', ['GembaTicket_Events_Render', 'shortcode']);
    register_block_type(__DIR__ . '/blocks/events', ['render_callback' => ['GembaTicket_Events_Render', 'block']]);
    wp_register_style('gembaticket-events', plugins_url('assets/events.css', __FILE__), [], GEMBATICKET_EVENTS_VERSION);
});
add_action('admin_menu', ['GembaTicket_Events_Settings', 'menu']);
// on init, not admin_init: the key check and the cache flush apply to every way of saving (admin, REST, WP-CLI)
add_action('init', ['GembaTicket_Events_Settings', 'register']);
add_filter('plugin_action_links_' . plugin_basename(__FILE__), static function (array $links): array {
    array_unshift($links, '<a href="' . esc_url(admin_url('options-general.php?page=gembaticket-events')) . '">' . esc_html__('Settings', 'gembaticket-events') . '</a>');
    return $links;
});
