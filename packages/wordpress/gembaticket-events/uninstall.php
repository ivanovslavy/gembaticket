<?php
// Removes the plugin's settings and every cached API answer.
defined('WP_UNINSTALL_PLUGIN') || exit;
foreach ((array) get_option('gembaticket_events_cache_keys', []) as $gembaticket_events_key) { delete_transient((string) $gembaticket_events_key); }
delete_option('gembaticket_events_cache_keys');
delete_option('gembaticket_events');
