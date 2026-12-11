-- Paw Overlay: Hyprland >= 0.55 (Lua config). Wayland apps can't place
-- themselves, so the compositor pins the strip along the bottom edge.
-- Add to ~/.config/hypr/hyprland/rules.lua (after any global opacity rule).
hl.window_rule({
    match            = { title = "paw-overlay" },
    float            = true,
    pin              = true,              -- every workspace
    no_initial_focus = true,
    no_focus         = true,
    no_blur          = true,
    no_shadow        = true,
    no_dim           = true,
    no_anim          = true,
    border_size      = 0,
    rounding         = 0,
    opacity          = "1.0 override",
    size             = { "monitor_w", "560" },  -- room for her at 200 %
    move             = { "0", "monitor_h-window_h" },
})

-- The app's own window (private mode, Stop).
hl.window_rule({ match = { title = "Paw Overlay" }, float = true, size = { "360", "510" }, center = true })

-- Private mode on/off: she sleeps and stops listening to keyboard and mouse.
hl.bind("CTRL + ALT + P", hl.dsp.exec_cmd("paw-overlay --private"))
