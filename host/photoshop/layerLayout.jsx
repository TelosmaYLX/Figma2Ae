/* Rebuild PSD clipping stacks whose base is a group, using the original
   footage created by AE. The temporary import supplies native AVLayer
   attributes (including adjustment effects), never rendered artwork. */
var F2APhotoshopLayout = (function () {
    function importComp(path, mode) {
        var o = new ImportOptions(new File(File.encode(path.replace(/\\/g, '/'))));
        o.importAs = mode;
        var item = app.project.importFile(o);
        if (!(item instanceof CompItem)) throw Error('AE 无法分层读取「' + o.file.displayName + '」。');
        return item;
    }

    function at(comp, path) {
        var layer;
        for (var i = 0; i < path.length; i++) {
            var step = path[i];
            layer = step[0] <= comp.numLayers ? comp.layer(step[0]) : null;
            if (!layer || (!step[2] && layer.name !== step[1])) throw Error('无法定位 PSD 图层「' + step[1] + '」。');
            comp = layer.source;
        }
        return layer;
    }

    function footageKey(item) {
        var n = item.name, slash = n.lastIndexOf('/');
        // A group placeholder can share a name and full-canvas dimensions
        // with the clipped artwork; the placeholder has no alpha channel.
        return '$' + (slash < 0 ? n : n.slice(0, slash)) + '\t' + item.width + '\t' + item.height +
            '\t' + item.mainSource.hasAlpha;
    }

    function originalSources(project, previous) {
        var byKey = {};
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (previous[item.id] || !(item instanceof FootageItem) || item.usedIn.length) continue;
            var key = footageKey(item);
            if (!byKey[key]) byKey[key] = [];
            byKey[key].push(item);
        }
        return byKey;
    }

    function bindSources(tasks, originals, previous) {
        var seen = {}, required = {}, replacements = {}, unused;
        for (var t = 0; t < tasks.length; t++) {
            var clips = tasks[t].clips;
            for (var c = 0; c < clips.length; c++) {
                if (tasks[t].present[c]) continue;
                var source = clips[c].source;
                if (seen[source.id]) continue;
                seen[source.id] = true;
                var key = footageKey(source);
                if (!required[key]) required[key] = [];
                required[key].push(source);
            }
        }
        function byImportOrder(a, b) { return a.id - b.id; }
        for (var key in required) if (required.hasOwnProperty(key)) {
            var from = required[key], to = originals[key];
            if (to && to.length > from.length) {
                // Unselected stacks stay clipped in the donor, leaving the same
                // unused footage as the original. Include it when pairing duplicates.
                if (!unused) unused = originalSources(app.project, previous);
                var originalIds = {}, candidates = unused[key] || [];
                for (var i = 0; i < to.length; i++) originalIds[to[i].id] = true;
                for (var n = 0; n < candidates.length; n++) {
                    if (!originalIds[candidates[n].id]) from.push(candidates[n]);
                }
            }
            if (!to || to.length !== from.length) throw Error('无法匹配原 PSD 剪贴素材「' + from[0].name + '」。');
            from.sort(byImportOrder); to.sort(byImportOrder);
            for (var j = 0; j < from.length; j++) replacements[from[j].id] = to[j];
        }
        return replacements;
    }

    function copyLinked(layer, original, owner, before) {
        layer.copyToComp(owner);
        var copy = owner.layer(1), locked = copy.locked;
        if (locked) copy.locked = false;
        copy.replaceSource(original, false);
        copy.name = layer.name;
        copy.moveBefore(before);
        if (locked) copy.locked = true;
        return copy;
    }

    function rebuild(task, replacements, passStacks, ranges) {
        var base = task.base, owner = base.containingComp, clips = task.clips;
        var selected = owner.selectedLayers;
        for (var s = 0; s < selected.length; s++) selected[s].selected = false;
        if (task.unwrap) {
            var old = base, nativeStack = old.source;
            base = copyLinked(task.donorBase, nativeStack.layer(nativeStack.numLayers).source, owner, old);
            old.locked = false;
            old.remove();
        }
        var name = base.name, mode = base.blendingMode, pass = base.collapseTransformation && !task.independent;
        var visible = base.enabled, opacity = base.opacity.value;
        for (var i = 0; i < clips.length; i++) {
            var existing = task.present[i];
            if (existing && existing.containingComp.id === owner.id) {
                var locked = existing.locked;
                if (locked) existing.locked = false;
                existing.moveBefore(base);
                if (locked) existing.locked = true;
            } else copyLinked(clips[i], existing ? existing.source : replacements[clips[i].source.id], owner, base);
        }
        var indices = [], first = base.index - clips.length;
        for (var j = first; j <= base.index; j++) indices.push(j);
        var stack = owner.layers.precompose(indices, name, true), wrapper = owner.layer(first);
        wrapper.blendingMode = mode;
        wrapper.collapseTransformation = pass;
        wrapper.enabled = visible;
        wrapper.opacity.setValue(opacity);
        for (var k = 1; k < stack.numLayers; k++) stack.layer(k).preserveTransparency = true;
        passStacks[stack.id] = pass;
        if (task.gray) ranges[stack.id] = task.gray;
    }

    function styleCompositing(layer) {
        var styles = layer.property('ADBE Layer Styles'), active = false;
        for (var i = 1; styles && styles.enabled && i <= styles.numProperties; i++) {
            var effect = styles(i), name = effect.matchName;
            if (!effect.enabled || name === 'ADBE Blend Options Group') continue;
            active = true;
            if (name !== 'innerShadow/enabled' && name !== 'dropShadow/enabled') return 'backdrop';
            var prefix = name.split('/')[0] + '/', mode = effect(prefix + 'mode2').value;
            if (mode === 1) continue; // Normal
            var color = effect(prefix + 'color').value;
            // Multiplying by black is equivalent to compositing black at the shadow's alpha.
            if (mode !== 5 || color[0] || color[1] || color[2]) return 'backdrop';
        }
        return active ? 'isolated' : 'none';
    }

    function stylesCompositeNormally(comp) {
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (styleCompositing(layer) === 'backdrop') return false;
            if (layer.source instanceof CompItem && layer.collapseTransformation &&
                !stylesCompositeNormally(layer.source)) return false;
        }
        return true;
    }

    function applyMaskFeather(layer, feather) {
        if (!layer || !(feather > 0)) return;
        var masks = layer.property('ADBE Mask Parade');
        if (!masks || !masks.numProperties) return;
        var locked = layer.locked;
        if (locked) layer.locked = false;
        try {
            for (var i = 1; i <= masks.numProperties; i++) {
                masks(i).property('ADBE Mask Feather').setValue([feather, feather]);
            }
        } finally { if (locked) layer.locked = true; }
    }

    function prepare(comp, spec, mode, previous) {
        var groups = {}, independent = {}, passStacks = {}, tasks = [], originals, donor;
        if (spec.donor) {
            originals = originalSources(app.project, previous);
            donor = importComp(spec.donor, mode);
        }
        for (var f = 0; spec.feathers && f < spec.feathers.length; f++) {
            var entry = spec.feathers[f];
            var targetComp = entry.donor ? donor : comp;
            if (targetComp) applyMaskFeather(at(targetComp, entry.path), entry.feather);
        }
        for (var i = 0; i < spec.stacks.length; i++) {
            var s = spec.stacks[i], clips = [], present = [];
            for (var j = 0; j < s.top.length; j++) {
                present.push(s.present && s.present[j] ? at(comp, s.present[j]) : null);
                clips.push(donor ? at(donor, s.top[j]) : present[j]);
            }
            tasks.push({base: at(comp, s.base), donorBase: s.unwrap ? at(donor, s.donorBase) : null, clips: clips, present: present,
                unwrap: s.unwrap, independent: s.independent, gray: s.gray});
        }
        var ranges = {};
        for (var r = 0; spec.ranges && r < spec.ranges.length; r++) {
            var range = spec.ranges[r], clip = at(comp, range.path);
            ranges[clip.source.id] = range.gray;
        }
        var maskItems = {};
        if (spec.maskFile) {
            var maskComp = importComp(spec.maskFile, ImportAsType.COMP);
            for (var m = 1; m <= maskComp.numLayers; m++) {
                var mask = maskComp.layer(m);
                maskItems[mask.name] = mask.source;
            }
        }
        for (var n = 0; n < spec.masks.length; n++) {
            var entry = spec.masks[n], group = at(comp, entry.path);
            if (entry.independent && stylesCompositeNormally(group.source)) independent[group.source.id] = true;
            if (spec.maskFile) {
                var asset = maskItems[entry.key];
                if (!asset) throw Error('无法读取 Photoshop 组蒙版。');
                groups[group.source.id] = asset;
                asset.name = group.name + ' 蒙版';
            }
        }
        if (spec.maskFile) maskComp.remove();
        if (tasks.length) {
            var replacements = donor ? bindSources(tasks, originals, previous) : {};
            for (var k = 0; k < tasks.length; k++) rebuild(tasks[k], replacements, passStacks, ranges);
        }
        return {groups: groups, independent: independent, passStacks: passStacks, ranges: ranges};
    }

    function maskKey(layer) {
        if (layer.source) return 's' + layer.source.id;
        return 'l' + (layer.id || (layer.containingComp.id + '/' + layer.index));
    }

    function capture(comp, state) {
        var masks = {}, styled = {};
        function walk(c, inherited, isolated) {
            for (var i = 1; i <= c.numLayers; i++) {
                var layer = c.layer(i), s = layer.source;
                var own = s && state.groups[s.id];
                var list = own ? inherited.concat([own]) : inherited;
                if (list.length) masks[maskKey(layer)] = list;
                if (s instanceof CompItem) walk(s, list, isolated || state.independent[s.id]);
                else if (isolated && layer.blendingMode === BlendingMode.NORMAL && styleCompositing(layer) === 'isolated') {
                    styled[maskKey(layer)] = true;
                }
            }
        }
        walk(comp, [], false);
        state.masks = masks;
        state.styled = styled;
    }

    function apply(comp, state) {
        var combined = {}, seen = {}, used = 0;
        function maskSource(list, owner) {
            if (list.length === 1) return list[0];
            var key = '';
            for (var i = 0; i < list.length; i++) key += '_' + list[i].id;
            if (combined[key]) return combined[key];
            var c = app.project.items.addComp('组蒙版', owner.width, owner.height, owner.pixelAspect, owner.duration, owner.frameRate);
            c.parentFolder = owner.parentFolder;
            for (var j = 0; j < list.length; j++) {
                var part = c.layers.add(list[j]);
                if (j) part.blendingMode = BlendingMode.STENCIL_ALPHA;
            }
            combined[key] = c;
            return c;
        }
        function blendRange(comp, base, gray) {
            // AE moves a clipped base's blending options onto a precomp. That
            // precomp has no PSD channel ranges. Read the live base footage's
            // luminance after the clipping stack has finished compositing.
            var matte = comp.layers.add(base.source);
            matte.name = base.name + ' 混合颜色带';
            matte.anchorPoint.setValue(base.anchorPoint.value);
            matte.position.setValue(base.position.value);
            matte.scale.setValue(base.scale.value);
            matte.rotation.setValue(base.rotation.value);
            matte.parent = base;
            var effects = matte.property('ADBE Effect Parade');
            effects.addProperty('ADBE Shift Channels')(1).setValue(9); // Full On, independent of source alpha.
            var extract = effects.addProperty('ADBE Extract');
            extract(3).setValue(gray[1]); extract(4).setValue(gray[2]);
            extract(5).setValue(gray[1] - gray[0]); extract(6).setValue(gray[3] - gray[2]);
            matte.blendingMode = BlendingMode.STENCIL_ALPHA;
            matte.shy = true;
        }
        function walk(c, consumed) {
            if (seen[c.id]) return;
            seen[c.id] = true;
            var layers = [], plates = {}, modern = c.numLayers && typeof c.layer(1).setTrackMatte === 'function';
            for (var i = 1; i <= c.numLayers; i++) layers.push(c.layer(i));
            var clipBase = state.passStacks[c.id] ? layers[layers.length - 1] : null;
            if (state.passStacks.hasOwnProperty(c.id)) {
                // Do this after selection: a base sent alone keeps its native
                // visibility, blending mode and opacity when its wrapper is removed.
                var bottom = layers[layers.length - 1], locked = bottom.locked;
                if (locked) bottom.locked = false;
                bottom.blendingMode = BlendingMode.NORMAL;
                bottom.enabled = true;
                bottom.opacity.setValue(100);
                if (locked) bottom.locked = true;
            }
            for (var j = 0; j < layers.length; j++) {
                var layer = layers[j], s = layer.source;
                var list = (state.masks[maskKey(layer)] || []).slice(consumed);
                if (s instanceof CompItem) {
                    var singleMask = list.length && state.independent[s.id] && layer.collapseTransformation;
                    if (singleMask) {
                        // Normal artwork can composite first. Apply a soft mask just once
                        // to its summed alpha, including where opaque children overlap.
                        layer.collapseTransformation = false;
                        walk(s, consumed + list.length);
                        var stencil = s.layers.add(maskSource(list, s));
                        stencil.name = stencil.source.name;
                        stencil.blendingMode = BlendingMode.STENCIL_ALPHA;
                        stencil.shy = true;
                        used++;
                        list = [];
                    } else if (layer.collapseTransformation) {
                        walk(s, consumed);
                        list = [];
                    } else walk(s, consumed + list.length);
                }
                if (clipBase && layer !== clipBase) {
                    var visible = clipBase.enabled;
                    layer.preserveTransparency = false;
                    if (modern) layer.setTrackMatte(clipBase, TrackMatteType.ALPHA);
                    else {
                        var duplicate = clipBase.duplicate();
                        duplicate.moveBefore(layer); duplicate.enabled = false; duplicate.shy = true;
                        layer.trackMatteType = TrackMatteType.ALPHA;
                    }
                    clipBase.enabled = visible;
                    continue;
                }
                if (!list.length || layer.hasTrackMatte) continue;
                // A selected child can leave its masked folder. AE evaluates a track matte
                // before its layer styles, which would cast a shadow from the matte edge.
                if (state.styled[maskKey(layer)] && !layer.preserveTransparency) {
                    var index = layer.index;
                    c.layers.precompose([index], layer.name, true);
                    layer = c.layer(index);
                }
                var source = maskSource(list, c), plate = modern && plates[source.id];
                if (!plate) {
                    plate = c.layers.add(source); plate.name = source.name;
                    plate.shy = true;
                    if (modern) { plate.moveToEnd(); plates[source.id] = plate; }
                    else plate.moveBefore(layer);
                }
                if (modern) layer.setTrackMatte(plate, TrackMatteType.ALPHA);
                else layer.trackMatteType = TrackMatteType.ALPHA;
                plate.enabled = false;
                used++;
            }
            if (state.ranges[c.id]) blendRange(c, layers[layers.length - 1], state.ranges[c.id]);
        }
        walk(comp, 0);
        return used;
    }

    return {prepare: prepare, capture: capture, apply: apply};
})();
