/* GembaTicket events block — editor UI (no build step: plain wp.* globals). The front end is rendered by PHP. */
(function (wp) {
  var el = wp.element.createElement, __ = wp.i18n.__;
  var IC = wp.blockEditor.InspectorControls, PB = wp.components.PanelBody, TC = wp.components.TextControl, RC = wp.components.RangeControl, SC = wp.components.SelectControl;
  wp.blocks.registerBlockType("gembaticket/events", {
    edit: function (props) {
      var a = props.attributes, set = function (k) { return function (v) { var o = {}; o[k] = v; props.setAttributes(o); }; };
      return el("div", wp.blockEditor.useBlockProps(),
        el(IC, null, el(PB, { title: __("Filters", "gembaticket-events") },
          el(TC, { label: __("Country (ISO code, e.g. BG)", "gembaticket-events"), value: a.country, onChange: set("country") }),
          el(TC, { label: __("City key (e.g. varna)", "gembaticket-events"), value: a.city, onChange: set("city") }),
          el(TC, { label: __("Category group (e.g. music)", "gembaticket-events"), value: a.segment, onChange: set("segment") }),
          el(TC, { label: __("Genre (e.g. music.rock)", "gembaticket-events"), value: a.genre, onChange: set("genre") }),
          el(RC, { label: __("Number of events", "gembaticket-events"), min: 1, max: 48, value: a.limit, onChange: set("limit") }),
          el(SC, { label: __("Language", "gembaticket-events"), value: a.lang, onChange: set("lang"), options: [{ label: __("Default", "gembaticket-events"), value: "" }, { label: "English", value: "en" }, { label: "Български", value: "bg" }, { label: "Español", value: "es" }] }),
          el(SC, { label: __("Theme", "gembaticket-events"), value: a.theme, onChange: set("theme"), options: [{ label: __("Default", "gembaticket-events"), value: "" }, { label: __("Light", "gembaticket-events"), value: "light" }, { label: __("Dark", "gembaticket-events"), value: "dark" }, { label: __("Follow the visitor", "gembaticket-events"), value: "auto" }] })
        )),
        el(wp.serverSideRender, { block: "gembaticket/events", attributes: a })
      );
    },
    save: function () { return null; }
  });
})(window.wp);
