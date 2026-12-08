<?php
// The editor script's dependencies (WordPress 6.0–6.4 need this file to register a block's "file:" script).
defined('ABSPATH') || exit;
return ['dependencies' => ['wp-block-editor', 'wp-blocks', 'wp-components', 'wp-element', 'wp-i18n', 'wp-server-side-render'], 'version' => '1.2.0'];
