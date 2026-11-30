use super::{Runtime, Surface};
use p3_render::{scene_math::Mem, sgl_clip::Rect, sgl_font::Font};

#[derive(Default)]
pub(super) struct LabelHints {
    entries: Vec<(Rect, Vec<u8>)>,
    ship_window: u32,
    ship_origin: i32,
}

impl LabelHints {
    pub(super) fn entries_empty(&self) -> bool { self.entries.is_empty() }
    pub(super) fn repaint(&mut self, area: Rect) {
        self.entries.retain(|(r, _)| !(area[0] <= r[0] && area[1] <= r[1] && area[2] >= r[2] && area[3] >= r[3]));
    }
}

// The SGL atlas and its kerning table use one byte per glyph, including CP1251.
fn shortened(font: &Font, text: &[u8], width: i32) -> Option<Vec<u8>> {
    if font.text_width(text) <= width { return None; }
    let mut label = Vec::new();
    // Prefer the single ellipsis if the current atlas actually supplies it.
    let dots: &[u8] = if font.map[0x85] != 0 { &[0x85] } else { b"..." };
    if font.text_width(dots) > width { return Some(label); }
    for &ch in text {
        label.push(ch);
        label.extend_from_slice(dots);
        let fits = font.text_width(&label) <= width;
        label.truncate(label.len() - dots.len());
        if !fits { label.pop(); break; }
    }
    label.extend_from_slice(dots);
    Some(label)
}

// Both native button draw methods leave the resolved rectangle in their frame.
fn button_bounds(m: &mut dyn Mem, esp: u32) -> Rect {
    let rect = esp - 0x48 - 16 + 0x38;
    [m.r32(rect) as i32, m.r32(rect+4) as i32,
        m.r32(rect+8) as i32, m.r32(rect+12) as i32]
}

// Town information uses formatted text; its production headings and rows
// share the same pair of columns regardless of the translated label widths.
fn town_info_column(caller: u32) -> Option<bool> {
    match caller {
        0x5b7d94 | 0x5b7e90 => Some(false),
        0x5b7ee9 | 0x5b8004 => Some(true),
        _ => None,
    }
}

impl Runtime<'_> {
    pub(super) fn draw_map_labels(&mut self, m: &mut dyn Mem, map: u32) {
        let handle = self.dispatch(m, 0x4c1b90, 0x6dcf20, &[]);
        self.surface.font = handle;
        let mode = std::mem::replace(&mut self.surface.mode, 1);
        let sx = i32::from(m.r16(map + 0x29e4) as i16);
        let sy = i32::from(m.r16(map + 0x29e6) as i16) - m.r32(map + 0x18) as i32;
        // Draw the whole label as one clipped operation. The outline and fill
        // share the same damage region, including where a label crosses its edge.
        for i in 0..m.r32(0x6de4b0).min(256) {
            let town = 0x6ddb98 + 52 * u32::from(m.r8(0x6de4b8 + i));
            self.surface.text_mode = match m.r8(town + 0x2b) {
                b'l' => 1, b'r' => 2, b'c' => 3, _ => self.surface.text_mode,
            };
            let x = m.r32(town) as i32 - sx;
            let y = m.r32(town + 4) as i32 - sy;
            let name_ptr = m.r32(0x6dda00 + 4 * i);
            let name = self.tr_cstr(m, name_ptr);
            let Some(font) = self.assets.fonts.get(&handle) else { break };
            let glyphs = font.draw(x, y, &name, self.surface.text_mode);
            self.surface.color = 0xffff_e288;
            let Some(bounds) = glyphs.iter().map(|&[_, _, x, y, w, h]| [x-1,y-1,x+w+1,y+h+1])
                .reduce(|a, b| [a[0].min(b[0]),a[1].min(b[1]),a[2].max(b[2]),a[3].max(b[3])]) else { continue };
            for clip in self.clip.passes(Some(bounds)) {
                let [cl, ct, cr, cb] = clip.unwrap_or(bounds);
                for (ox, oy, colour) in [(-1,-1,0xff00_0000),(1,1,0xff00_0000),(-1,1,0xff00_0000),(1,-1,0xff00_0000),(0,0,0xffff_e288)] {
                    self.surface.color = colour;
                    for &[u, v, dx, dy, w, h] in &glyphs {
                        let (dx, dy) = (dx + ox, dy + oy);
                        let (l, t, r, b) = (dx.max(cl), dy.max(ct), (dx+w).min(cr), (dy+h).min(cb));
                        if l < r && t < b {
                            self.surface.blit(&mut self.assets, handle, (u+l-dx,v+t-dy,l,t,r-l,b-t));
                        }
                    }
                }
            }
        }
        self.surface.mode = mode;
    }

    // Point-drawn labels for which the original UI supplies a control or table.
    pub(super) fn point_label_bounds(&mut self, m: &mut dyn Mem, x: i32, y: i32) -> Option<Rect> {
        if self.stack.iter().any(|&f| matches!(f, 0x4b5a90 | 0x452600)) { return None; }
        if let Some(i) = self.stack.iter().rposition(|&f| f == 0x420a10) {
            let caller = m.r32(self.esps[i]);
            if let Some((left, right)) = self.town_info_bounds(m, caller) {
                let height = self.assets.fonts.get(&self.surface.font)?.cell.1 as i32;
                return Some([left, y, right, y + height]);
            }
        }
        if let Some(i) = self.stack.iter().rposition(|&f| matches!(f, 0x464c80 | 0x4c74c0)) {
            let [left, top, right, bottom] = button_bounds(m, self.esps[i]);
            return Some([left+2, top, right-2, bottom]);
        }
        let bridge = self.stack.iter().rposition(|&f| f == 0x4bb3e0);
        let caller = bridge.map(|i| m.r32(self.esps[i])).unwrap_or(0);
        if let Some(i) = self.stack.iter().rposition(|&f| f == 0x4797c0) {
            let panel = self.draw_receivers[i];
            let columns = m.r32(panel + 0x1048) as i32;
            let inset = m.r32(panel + 0x1044) as i32;
            let span = m.r32(panel + 0x2c) as i32 - 2 * inset;
            let label = span - 3 * columns;
            let (left, right) = match caller {
                0x479961 | 0x4799c6 | 0x479c08 => (x, x + span - 82),
                0x4799fc | 0x479ac9 => (x, x + label - 4),
                0x479a1c | 0x479a31 | 0x479a4a => (x - columns + 4, x + 1),
                _ => (0, 0),
            };
            if right > left {
                let height = self.assets.fonts.get(&self.surface.font)?.cell.1 as i32;
                return Some([left, y, right, y + height]);
            }
        }
        // Stock-page headers and ware names are right-aligned in 80px columns.
        if matches!(caller, 0x5da0a6 | 0x5da0b7 | 0x5da0cb | 0x5da0de | 0x5da195 | 0x5da47a) {
            let height = self.assets.fonts.get(&self.surface.font)?.cell.1 as i32;
            return Some([x - 74, y, x + 1, y + height]);
        }
        // Warehouse figures end 200px to the right of the labels. Leave
        // room for the widest stock figure and the gap before it.
        if matches!(caller, 0x5db0e5 | 0x5db0fc | 0x5db113 | 0x5db12e | 0x5db14c
            | 0x5db16f | 0x5db18c | 0x5db1a5) {
            let height = self.assets.fonts.get(&self.surface.font)?.cell.1 as i32;
            return Some([x, y, x + 152, y + height]);
        }
        let goods_table = match caller {
            0x4a7a0a => Some((0x4a7390, 0xac, true)), // trade parchment
            0x5f5c99 | 0x5f5e85 | 0x5f605c | 0x5f6233 | 0x5f6406 =>
                Some((0x5f5a60, 0x94, false)), // shipyard materials
            _ => None,
        };
        if let Some((draw, offset, align_right)) = goods_table {
            let i = self.stack.iter().rposition(|&f| f == draw)?;
            let table = self.draw_receivers[i] + offset;
            let widths = m.r32(table + 0x1c);
            if widths == 0 || m.r32(table + 0x18) == 0 { return None; }
            let width = m.r32(widths) as i32;
            // The trade chart starts on the bevel at the left of the parchment.
            let (left, right) = if align_right { (x-width+10, x+1) } else { (x, x+width) };
            let h = self.assets.fonts.get(&self.surface.font)?.cell.1 as i32;
            return Some([left, y, right, y+h]);
        }
        let col = match caller {
            0x473f6f | 0x4745b6 => { self.labels.ship_origin = x; 0 },
            0x473faa | 0x4745f7 => 1,
            0x47402e | 0x4746aa => 2,
            _ => return self.control_label_bounds(m, x, y),
        };
        let table = self.labels.ship_window + 0x838;
        if m.r32(table+0x18) <= col { return None; }
        let widths = m.r32(table+0x1c);
        let spacing = m.r32(table+0x20);
        let mut left = self.labels.ship_origin;
        for n in 0..col {
            left += (m.r32(widths+4*n) + m.r32(spacing+4*n)) as i32;
        }
        let right = left + m.r32(widths+4*col) as i32;
        Some([left, y, right, y + self.assets.fonts.get(&self.surface.font)?.cell.1 as i32])
    }

    fn town_info_bounds(&self, m: &mut dyn Mem, caller: u32) -> Option<(i32, i32)> {
        let right_column = town_info_column(caller)?;
        let i = self.stack.iter().rposition(|&f| f == 0x5b77f0)?;
        let panel = self.draw_receivers[i];
        // The popup's text layout reads its absolute position directly.
        let x = m.r32(panel + 0x14) as i32;
        let width = m.r32(panel + 0x2c) as i32;
        let middle = x + width / 2;
        Some(if right_column { (middle + 8, x + width - 20) } else { (x + 50, middle - 8) })
    }

    pub(super) fn layout_town_info_column(&self, m: &mut dyn Mem, esp: u32) {
        let caller = m.r32(esp);
        if town_info_column(caller) == Some(true) {
            if let Some((left, _)) = self.town_info_bounds(m, caller) {
                m.w32(esp + 8, left as u32);
            }
        }
    }

    // Slot +0x9c draws a game window at its position relative to the parent
    // origin supplied to Draw. Use the innermost containing window. The fixed
    // size/position getters identify the native layout used for these fields.
    fn control_label_bounds(&self, m: &mut dyn Mem, x: i32, y: i32) -> Option<Rect> {
        if self.target_tex.is_some() || self.canvas_active { return None; }
        for i in (0..self.stack.len()).rev() {
            let obj = self.draw_receivers[i];
            if obj == 0 { continue; }
            let vt = m.r32(obj);
            if !(0x660000..0x700000).contains(&vt) || m.r32(vt+0x9c) != self.stack[i] ||
                m.r32(vt+0x40) != 0x402470 || m.r32(vt+0x60) != 0x402530 { continue; }
            let esp = self.esps[i];
            let l = m.r32(esp+8).wrapping_add(m.r32(obj+0x14)) as i32;
            let t = m.r32(esp+12).wrapping_add(m.r32(obj+0x18)) as i32;
            let r = l.saturating_add(m.r32(obj+0x2c) as i32);
            let b = t.saturating_add(m.r32(obj+0x30) as i32);
            if l <= x && x <= r && t <= y && y < b {
                return Some([l,t,r,b]);
            }
        }
        // Some custom panels draw through an explicit rectangular clip
        // instead of a window object. Never use the dirty repaint region.
        if self.clip.mode == 1 {
            let [l,t,r,b] = self.clip.clip;
            if l <= x && x <= r && t <= y && y < b { return Some([l,t,r,b]); }
        }
        None
    }

    pub(super) fn label_glyphs(&mut self, x: i32, y: i32, text: &[u8], rect: Option<Rect>) -> Vec<[i32; 6]> {
        let Surface {font: handle, text_mode: mode, ..} = self.surface;
        let Some(font) = self.assets.fonts.get(&handle) else {return Vec::new()};
        let Some([l, t, r, b]) = rect.filter(|a| a[2] > a[0] && a[3] > a[1] && y < a[3] && y + font.cell.1 as i32 > a[1]) else {
            return font.draw(x,y,text,mode);
        };
        let width = match mode { 2 => x-l, 3 => (2*(x-l)+1).min(2*(r-x)), _ => r-x };
        let row = [l,y.max(t),r,b.min(y+font.cell.1 as i32)];
        let trimmed = shortened(font, text, width.max(0));
        if self.target_tex.is_none() && !self.canvas_active {
            self.labels.entries.retain(|(prev,_)| *prev != row);
            if trimmed.is_some() && !text.is_empty() {
                self.labels.entries.push((row, text.to_vec()));
            }
        }
        font.draw(x, y, trimmed.as_deref().unwrap_or(text), mode)
            .into_iter()
            .filter_map(|[sx, sy, dx, dy, w, h]| {
                let left = dx.max(l);
                let right = (dx + w).min(r);
                (right > left).then_some([sx + left - dx, sy, left, dy, right - left, h])
            })
            .collect()
    }

    pub(super) fn ship_sort_button(&self, f: u32, receiver: u32) -> bool {
        self.labels.ship_window != 0 && receiver == self.labels.ship_window + 0xbd8
            && matches!(f, 0x4c74c0 | 0x464c80)
    }

    pub(super) fn draw_ship_sort_caption(&mut self, m: &mut dyn Mem, button: u32) {
        let mode = usize::from(m.r8(self.labels.ship_window + 0xccc));
        let captions = [
            ("Convoy", "Конвой"), ("Name", "Название"), ("Type", "Тип"),
            ("Weapons", "Вооружение"), ("Condition", "Состояние"),
        ];
        let Some(&(en, ru)) = captions.get(mode) else { return; };
        let russian = self.language.options.get(self.language.active)
            .is_some_and(|(code, _)| code == "rus");
        let text: Vec<u8> = if russian {
            ru.chars().map(|ch| (ch as u32 - 0x0410 + 0xc0) as u8).collect()
        } else {
            en.as_bytes().to_vec()
        };
        // The ship-list layout registers this button directly in the screen's
        // window manager, with screen coordinates rather than a parent offset.
        let left = m.r32(button + 0x14) as i32;
        let top = m.r32(button + 0x18) as i32;
        let width = m.r32(button + 0x2c) as i32;
        let height = m.r32(button + 0x30) as i32;
        let (right, bottom) = (left + width, top + height);
        if width <= 4 || height <= 0 || self.clip.passes(Some([left,top,right,bottom])).is_empty() {
            return;
        }
        let handle = m.r32(crate::navmap::font_handle(1) + 0x98);
        let Some(font) = self.assets.fonts.get(&handle) else { return; };
        let y = top + (height - font.cell.1 as i32) / 2;
        let saved = (self.surface.font, self.surface.text_mode, self.surface.color, self.surface.mode);
        (self.surface.font, self.surface.text_mode, self.surface.color, self.surface.mode) = (handle, 3, 0xff000000, 1);
        for [sx, sy, dx, dy, w, h] in self.label_glyphs(left+width/2, y, &text, Some([left+2,top,right-2,bottom])) {
            self.blit_clipped(handle, (sx, sy, dx, dy, w, h));
        }
        (self.surface.font, self.surface.text_mode, self.surface.color, self.surface.mode) = saved;
    }

    pub(super) fn label_tooltip(&mut self, m: &mut dyn Mem, f: u32, ecx: u32, esp: u32) -> Option<u32> {
        if matches!(f, 0x473220 | 0x4751d0 | 0x473b20 | 0x4743f0) { self.labels.ship_window = ecx; }
        if (self.labels.entries.is_empty() && self.town_route_target.is_none()) || ecx == 0 { return None; }
        // Only override the child's GetCurrentTooltipText called by the native
        // tooltip's visibility check and layout. Timing, placement and paint stay native.
        let parent = self.stack.iter().rev().nth(1)?;
        if !matches!(parent,0x4b8380 | 0x4b80d0) { return None; }
        let vtable = m.r32(ecx);
        if f != m.r32(vtable.wrapping_add(0x100)) { return None; }
        let (x,y) = self.input.cursor;
        let full = if let Some(hint) = self.town_route_hint(m, ecx) {
            hint.to_vec()
        } else {
            self.labels.entries.iter().rev().find(|(r,_)| x>=r[0] && x<r[2] && y>=r[1] && y<r[3])?.1.clone()
        };
        let result = m.r32(esp+4);
        self.cstring_set(m, result, &full);
        Some(result)
    }
}
