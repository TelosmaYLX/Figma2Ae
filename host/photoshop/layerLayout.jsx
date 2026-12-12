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
        // A collapsed folder bypasses the coverage and extraction effects.
        if (task.independent && base.collapseTransformation) base.collapseTransformation = false;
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
        if (task.independent || task.gray || task.under || task.key) {
            ranges[stack.id] = {gray: task.gray, under: task.under, coverage: task.independent,
                key: task.key, destination: task.destination};
        }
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
                unwrap: s.unwrap, independent: s.independent, gray: s.gray, under: s.under,
                key: s.key, destination: s.destination});
        }
        var ranges = {}, knockouts = {}, passCuts = {}, protectBackground = false;
        for (var n = 0; spec.knockouts && n < spec.knockouts.length; n++) {
            var cut = spec.knockouts[n], target = at(comp, cut.path);
            knockouts[maskKey(target)] = cut;
            if (cut.isolate) at(comp, cut.path.slice(0, -1)).collapseTransformation = false;
            if (cut.pass || cut.restore) {
                var id = target.containingComp.id;
                if (!passCuts[id]) passCuts[id] = [];
                if (cut.restore) passCuts[id].push(cut);
            }
            if (cut.background) protectBackground = true;
        }
        for (var r = 0; spec.ranges && r < spec.ranges.length; r++) {
            var range = spec.ranges[r], clip = at(comp, range.path);
            ranges[clip.source.id] = range;
            // The single child's blend is evaluated outside its wrapper.
            // Its group mask and opacity belong on that child's coverage.
            for (var b = 0; range.blends && b < range.blends.length; b++) {
                var wrapper = clip.source.layer(b + 1);
                for (var d = 0; d < range.blends[b].through; d++) {
                    independent[wrapper.source.id] = true;
                    wrapper = wrapper.source.layer(1);
                }
            }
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
            // A translucent pass-through group blends first. Distributing its
            // mask and opacity to each child would attenuate overlapping pixels twice.
            var groupId = group.source.id;
            if (entry.composite && !ranges[groupId] && !independent[groupId] && !passCuts[groupId]) passCuts[groupId] = [];
            if (spec.maskFile) {
                var asset = maskItems[entry.key];
                if (!asset) throw Error('无法读取 Photoshop 组蒙版。');
                groups[group.source.id] = asset;
                asset.name = group.name + ' 蒙版';
            }
        }
        if (tasks.length) {
            var replacements = donor ? bindSources(tasks, originals, previous) : {};
            for (var k = 0; k < tasks.length; k++) rebuild(tasks[k], replacements, passStacks, ranges);
        }
        if (spec.maskFile) {
            for (var key in ranges) {
                var value = ranges[key];
                if (value.key) value.carrier = maskComp.layer(value.key);
                if (value.pair) value.pair = [maskComp.layer(value.pair[0]), maskComp.layer(value.pair[1])];
            }
        }
        return {groups: groups, independent: independent, passStacks: passStacks, ranges: ranges,
            knockouts: knockouts, passCuts: passCuts, protectBackground: protectBackground};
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

    function setChannelInputs(effect, index, alpha) {
        // Set Channels defaults to RGBA in that order.
        for (var i = 1; i <= 5; i += 2) effect(i).setValue(index);
        effect(7).setValue(alpha ? alpha.index : index);
    }

    function restoreChannelInputs(state, source, destination) {
        // copyToComp does not transfer layer references across compositions.
        for (var i = 0; i < state.channelInputs.length; i++) {
            var pair = state.channelInputs[i];
            if (!isValid(pair.layer) || pair.layer.containingComp.id !== source.id) continue;
            var layer = destination.layer(pair.layer.index);
            setChannelInputs(layer.property('ADBE Effect Parade')(pair.effect), pair.input.index, pair.alpha);
        }
    }

    function clippedRange(layer, base, range, state) {
        var stack = layer.source, owner = layer.containingComp;
        var p = base.position.value, a = base.anchorPoint.value, anchor = layer.anchorPoint.value;
        var x = p[0] - a[0], y = p[1] - a[1];
        // Keep the original wrapper's styles, blend mode and opacity. Blend
        // Ranges From Source only works with the actual PSD as the AV source.
        layer.replaceSource(base.source, false);
        layer.anchorPoint.setValue([anchor[0] - x, anchor[1] - y]);
        var baseOnly = stack.numLayers === 1;
        if (baseOnly && !base.property('ADBE Mask Parade').numProperties) return;
        if (range.separate && !range.destinationOnly && !baseOnly) {
            // With Blend Clipped Layers As Group off only the base is ranged.
            // The clips are bounded by its original alpha, before Blend If.
            var clips = owner.layers.add(stack);
            clips.moveBefore(layer);
            clips.name = layer.name + ' 剪贴';
            clips.enabled = layer.enabled;
            clips.opacity.setValue(layer.opacity.value);
            clips.parent = layer;
            if (stack.numLayers > 2 && typeof base.setTrackMatte === 'function') {
                for (var j = 1; j < stack.numLayers; j++) {
                    var child = stack.layer(j);
                    child.preserveTransparency = false;
                    child.setTrackMatte(base, TrackMatteType.ALPHA);
                }
                base.enabled = false;
                clips.collapseTransformation = true;
                return;
            }
            if (stack.numLayers === 2) {
                clips.blendingMode = stack.layer(1).blendingMode;
                stack.layer(1).blendingMode = BlendingMode.NORMAL;
            }
            for (var i = 1; i < stack.numLayers; i++) stack.layer(i).preserveTransparency = false;
            base.moveToBeginning();
            base.blendingMode = BlendingMode.STENCIL_ALPHA;
            return;
        }

        // PS blends clipped colors first, then applies the base's coverage
        // once. AE Preserve Transparency alone darkens translucent edges.
        if (range.smart) {
            if (!state.carriers) state.carriers = {};
            state.carriers[layer.id] = true;
        } else clipCoverage(base);

        // Set Channels reads source pixels before transforms. A cropped import
        // needs a same-size window into the live, canvas-sized clipping stack.
        var input = stack;
        if (base.width !== stack.width || base.height !== stack.height || x || y) {
            input = app.project.items.addComp(stack.name, base.width, base.height, stack.pixelAspect,
                stack.duration, stack.frameRate);
            input.parentFolder = stack.parentFolder;
            var content = input.layers.add(stack);
            content.position.setValue([stack.width / 2 - x, stack.height / 2 - y]);
        }
        connect(layer, input, state, ' 剪贴');
    }

    // These layers are created in the imported PSD or a new precomp.
    // Never change the existing destination timeline's Shy switch.
    function auxiliary(layer) {
        layer.shy = true;
        layer.containingComp.hideShyLayers = true;
    }

    function hiddenInput(layer, input, suffix) {
        var feed = layer.containingComp.layers.add(input);
        feed.moveAfter(layer);
        auxiliary(feed);
        feed.enabled = false;
        feed.name = layer.name + suffix;
        return feed;
    }

    function connect(layer, input, state, suffix, coverage) {
        var feed = hiddenInput(layer, input, suffix);
        var alpha = coverage && coverage !== input && hiddenInput(layer, coverage, ' 透明度');
        var effect = layer.property('ADBE Effect Parade').addProperty('ADBE Set Channels');
        setChannelInputs(effect, feed.index, alpha);
        if (!state.channelInputs) state.channelInputs = [];
        state.channelInputs.push({layer: layer, effect: effect.propertyIndex, input: feed, alpha: alpha});
    }

    function isolateMatte(layer) {
        if (!layer.hasTrackMatte) return layer;
        var owner = layer.containingComp, index = layer.index;
        var matteIndex = typeof layer.setTrackMatte === 'function' ? layer.trackMatteLayer.index : index - 1;
        owner.layers.precompose([index, matteIndex], layer.name, true);
        return owner.layer(Math.min(index, matteIndex));
    }

    function clipCoverage(base) {
        if (base.property('ADBE Mask Parade').numProperties || base.hasTrackMatte) return;
        var alpha = base.duplicate();
        alpha.name = base.name + ' 透明度';
        alpha.parent = base;
        alpha.moveToBeginning();
        alpha.blendingMode = BlendingMode.STENCIL_ALPHA;
        auxiliary(alpha);
        base.property('ADBE Effect Parade').addProperty('ADBE Shift Channels')(1).setValue(9);
    }

    function knockout(layer, cut) {
        var styles = layer.property('ADBE Layer Styles');
        var fill = styles('ADBE Blend Options Group')('ADBE Adv Blend Group')('ADBE Layer Fill Opacity2').value;
        if (fill === 100 || !layer.enabled || layer.locked) return;
        // Cut by coverage * opacity, then add coverage * opacity * Fill.
        // Normal source-over would attenuate translucent edges a second time.
        styles.enabled = false;
        var hole = layer.duplicate();
        hole.moveAfter(layer);
        hole.name = layer.name + ' 挖空';
        hole.parent = layer;
        hole.opacity.expression = 'parent.active ? parent.transform.opacity : 0';
        hole.blendingMode = BlendingMode.SILHOUETE_ALPHA;
        auxiliary(hole);
        if (cut.restore) { cut.hole = hole; cut.fill = fill; }
        layer.property('ADBE Effect Parade').addProperty('ADBE Geometry2')(9).setValue(fill);
        layer.blendingMode = BlendingMode.ALPHA_ADD;
    }

    function extractGray(layer, gray) {
        var fx = layer.property('ADBE Effect Parade').addProperty('ADBE Extract');
        fx(3).setValue(gray[1]); fx(4).setValue(gray[2]);
        // Photoshop includes both endpoints in the transition.
        fx(5).setValue(Math.min(255, gray[1] - gray[0] + 1));
        fx(6).setValue(Math.min(255, gray[3] - gray[2] + 1));
        return fx;
    }

    // Both consumers reference the same editable artwork. Build from the
    // bottom up so a lower group's masks, styles and ranges are already live.
    function backdrop(layer) {
        var owner = layer.containingComp, indices = [];
        for (var i = layer.index + 1; i <= owner.numLayers; i++) indices.push(i);
        if (!indices.length) return null;
        owner.layers.precompose(indices, layer.name + ' 下方', true);
        return owner.layer(layer.index + 1);
    }

    function crossfade(result, lower, matte) {
        result.setTrackMatte(matte, TrackMatteType.ALPHA);
        if (lower) {
            lower.setTrackMatte(matte, TrackMatteType.ALPHA_INVERTED);
            result.blendingMode = BlendingMode.ALPHA_ADD;
            // Hiding the result must also remove the inverse cut in the backdrop.
            matte.parent = result;
            matte.opacity.expression = 'parent.active ? value : 0';
        }
        matte.enabled = false;
        auxiliary(matte);
    }

    function matchingComp(owner, name, folder) {
        var comp = app.project.items.addComp(name, owner.width, owner.height, owner.pixelAspect,
            owner.duration, owner.frameRate);
        comp.parentFolder = folder || owner.parentFolder;
        return comp;
    }

    // Blend If on a pass-through group samples the blended color, with
    // coverage from the isolated group. Subtract the uncovered backdrop
    // in premultiplied RGB to keep a translucent background out of the group.
    function passColor(layer, lower, coverage, folder) {
        var owner = layer.containingComp, name = layer.name, copy = lower.duplicate(), index = layer.index;
        layer.opacity.setValue(100);
        var blended = owner.layers.precompose([index, copy.index], name + ' 穿透', true);
        blended.parentFolder = folder;
        var uncovered = matchingComp(owner, name + ' 底色', folder);
        uncovered.layers.addSolid([0, 0, 0], name + ' 黑底', owner.width, owner.height, owner.pixelAspect);
        var back = uncovered.layers.add(lower.source), mask = uncovered.layers.add(coverage);
        if (typeof back.setTrackMatte === 'function') back.setTrackMatte(mask, TrackMatteType.ALPHA_INVERTED);
        else back.trackMatteType = TrackMatteType.ALPHA_INVERTED;
        mask.enabled = false;

        var view = matchingComp(owner, name + ' 混合', folder);
        var under = view.layers.add(coverage), bottom = view.layers.add(uncovered);
        var effects = view.layers.add(blended).property('ADBE Effect Parade');
        bottom.enabled = false;
        effects.addProperty('ADBE Solid Composite')(2).setValue([0, 0, 0, 1]);
        var calc = effects.addProperty('ADBE Compound Arithmetic');
        calc(1).setValue(bottom.index);
        calc(2).setValue(3); // Subtract
        var matte = effects.addProperty('ADBE Set Matte3');
        matte(1).setValue(under.index);
        matte(5).setValue(0);
        matte(6).setValue(0);
        effects.addProperty('ADBE Remove Color Matting');
        layer = owner.layer(index);
        layer.replaceSource(view, false);
        return layer;
    }

    function replaceAlpha(layer, source) {
        var matte = layer.property('ADBE Effect Parade').addProperty('ADBE Set Matte3');
        matte(1).setValue(source.index);
        matte(5).setValue(0);
        matte(6).setValue(0);
        source.enabled = false;
    }

    function opaque(layer) {
        layer.property('ADBE Effect Parade').addProperty('ADBE Shift Channels')(1).setValue(9);
    }

    function passLayers(base, under, plan, index, outer, folder) {
        var owner = base, name = base.name, spec = plan[index], first = base.layer(1);
        function helper(suffix) { return matchingComp(owner, name + ' ' + suffix, folder); }
        var paint = first;
        for (var i = 0; i < spec.through; i++) paint = paint.source.layer(paint.source.numLayers);
        var mode = paint.blendingMode, locked = paint.locked, top = base;
        // A pass-through group's opacity and mask mix the already blended
        // result with the original lower layers. They do not dim its input.
        var fade, stencil;
        if (spec.through === 1 && !first.locked && typeof first.setTrackMatte === 'function') {
            var head = first.source.layer(1);
            if (head !== paint && head.blendingMode === BlendingMode.STENCIL_ALPHA) {
                stencil = head.source;
                head.remove();
            }
            if (stencil || first.opacity.value !== 100) {
                fade = first.opacity.value;
                first.opacity.setValue(100);
            }
        }
        if (locked) paint.locked = false;
        if (spec.inner && spec.inner.length) {
            var nested = passLayers(paint.source, under, spec.inner, 0, false, folder);
            paint.replaceSource(nested.color, false);
        }
        paint.blendingMode = BlendingMode.NORMAL;
        if (locked) paint.locked = true;
        if (base.numLayers > 1) {
            top = base.layers.precompose([1], first.name, true);
            base.layer(1).remove();
            if (index + 1 < plan.length) base = passLayers(base, under, plan, index + 1, false, folder).color;
        } else base = null;
        function finish(color, coverage) {
            if (fade === undefined && (outer || color === coverage)) return {color: color, coverage: coverage};
            var view = helper('内容');
            var lower = fade !== undefined && base ? view.layers.add(base) : null;
            var output = view.layers.add(color);
            if (color !== coverage) replaceAlpha(output, view.layers.add(coverage));
            if (fade !== undefined) {
                var mask = stencil ? view.layers.add(stencil) : view.layers.addSolid([1, 1, 1],
                    name + ' 透明度', owner.width, owner.height, owner.pixelAspect, owner.duration);
                mask.opacity.setValue(fade);
                crossfade(output, lower, mask);
            }
            return {color: view, coverage: view};
        }
        if (mode === BlendingMode.NORMAL && !base) return finish(top, top);
        var direct = (spec.direct && !base) || /^(lbrn|lddg|vLit|lLit|hMix)$/.test(spec.mode);
        // The color input uses the intersection with the backdrop. The
        // output alpha uses the union of the group's own layers only.
        var overlap = under;
        if (base || !direct) {
            overlap = helper('交叠');
            var bg = overlap.layers.add(under);
            if (spec.solidBase && (direct || spec.direct)) opaque(bg);
            if (!direct) {
                var fg = overlap.layers.add(top);
                if (typeof bg.setTrackMatte === 'function') bg.setTrackMatte(fg, TrackMatteType.ALPHA);
                else bg.trackMatteType = TrackMatteType.ALPHA;
                fg.enabled = false;
            }
            if (base) overlap.layers.add(base);
        }
        // Burn, Dodge and Difference apply the relative source opacity
        // before blending. A neutral fill under the top supplies that ratio.
        var input = top;
        if (!direct && base && /^(idiv|div |diff)$/.test(spec.mode)) {
            input = helper('填充');
            var fill = input.layers.add(base).property('ADBE Effect Parade').addProperty('ADBE Tint');
            if (spec.mode === 'idiv') fill(1).setValue([1, 1, 1, 1]);
            else fill(2).setValue([0, 0, 0, 1]);
            input.layers.add(top);
        }
        var full = helper('混合');
        var back = full.layers.add(overlap);
        if (!direct || !base) opaque(back);
        var tint = full.layers.add(input);
        tint.blendingMode = mode;
        opaque(tint);
        if (direct) {
            if (!base) return finish(full, top);
            var result = helper('组内容');
            result.layers.add(base);
            replaceAlpha(result.layers.add(full), result.layers.add(top));
            return finish(result, result);
        }
        var coverage = top, color = full;
        if (input !== top) coverage = input;
        else if (base) {
            color = helper('组内容');
            replaceAlpha(color.layers.add(overlap), color.layers.add(base));
            replaceAlpha(color.layers.add(full), color.layers.add(top));
            coverage = color;
        }
        var view = helper('颜色');
        view.layers.add(top);
        replaceAlpha(view.layers.add(color), view.layers.add(overlap));
        return finish(view, coverage);
    }

    function folderBlend(layer, range, state) {
        var owner = layer.containingComp, name = layer.name, enabled = layer.enabled;
        var opacity = layer.opacity.value, blend = layer.blendingMode, locked = layer.locked;
        if (locked) layer.locked = false;
        var lower = range.pass && enabled && backdrop(layer), coverage, color;
        var helpers = lower && layer.source.parentFolder.items.addFolder(name + ' 混合辅助');
        if (lower && range.blends && range.blends.length) {
            var mix = passLayers(layer.source, lower.source, range.blends, 0, true, helpers);
            layer.collapseTransformation = false;
            color = mix.color;
            layer.replaceSource(mix.coverage, false);
            coverage = mix.coverage;
        } else if (lower) {
            coverage = layer.source;
            layer = passColor(layer, lower, coverage, helpers);
        }
        if (layer.property('ADBE Mask Parade').numProperties) {
            // Keep the native editable vector mask upstream of the style.
            var index = layer.index;
            layer.enabled = true;
            layer.opacity.setValue(100);
            layer.blendingMode = BlendingMode.NORMAL;
            owner.layers.precompose([index], name, true);
            layer = owner.layer(index);
            if (color) coverage = layer.source;
        }
        // Only the imported PSD layer has AE's native Blend Ranges From Source.
        // Its pixels remain driven by the live group, including after a save.
        var picked = owner.selectedLayers;
        for (var t = 0; t < picked.length; t++) picked[t].selected = false;
        range.carrier.copyToComp(owner);
        var output = owner.layer(1);
        output.moveBefore(layer);
        output.enabled = enabled;
        output.opacity.setValue(opacity);
        output.blendingMode = blend;
        output.name = name;
        output.source.name = name + ' 混合选项';
        var source = layer.source;
        layer.remove();
        connect(output, color || source, state, ' 内容', coverage);
        if (locked) output.locked = true;
        return output;
    }

    function independentClips(layer, base, pair, state) {
        var owner = layer.containingComp, stack = layer.source;
        var p = layer.position.value, a = layer.anchorPoint.value, dx = p[0] - a[0], dy = p[1] - a[1];
        var lower = backdrop(layer);
        if (lower) {
            var input = stack.layers.add(lower.source);
            input.position.setValue([owner.width / 2 - dx, owner.height / 2 - dy]);
            input.moveToEnd();
        }
        // Evaluate Blend If on the base at full coverage, then composite each
        // clip in its own mode. Apply the base alpha and opacity only once.
        layer.replaceSource(base.source, false);
        var selected = stack.selectedLayers;
        for (var i = 0; i < selected.length; i++) selected[i].selected = false;
        layer.copyToComp(stack);
        var raw = stack.layer(1);
        raw.moveBefore(base);
        raw.anchorPoint.setValue(base.anchorPoint.value);
        raw.position.setValue(base.position.value);
        raw.opacity.setValue(100);
        raw.property('ADBE Effect Parade').addProperty('ADBE Shift Channels')(1).setValue(9);
        for (var j = 1; j < raw.index; j++) stack.layer(j).preserveTransparency = false;
        if (pair) {
            // The source range filters just the base. The destination range
            // filters the completed stack once, including independent clips.
            var index = raw.index;
            raw.property('ADBE Layer Styles').enabled = false;
            stack.layers.precompose([index], raw.name, true);
            folderBlend(stack.layer(index), {carrier: pair[0]}, state);
        }
        selected = owner.selectedLayers;
        for (var k = 0; k < selected.length; k++) selected[k].selected = false;
        base.copyToComp(owner);
        var matte = owner.layer(1), pos = base.position.value;
        matte.moveBefore(layer);
        matte.position.setValue([pos[0] + dx, pos[1] + dy]);
        matte.opacity.setValue(layer.opacity.value);
        matte.name = layer.name + ' 透明度';
        base.remove();
        var result = owner.layers.add(stack);
        result.moveBefore(layer);
        result.anchorPoint.setValue(a);
        result.position.setValue(p);
        if (pair) {
            // Keep transparent backdrop pixels and only filter its covered
            // fraction. AE ignores a track matte's own matte unless precomposed.
            var gate = matchingComp(owner, layer.name + ' 下方范围');
            folderBlend(gate.layers.add(lower.source), {carrier: pair[1]}, state);
            var empty = gate.layers.add(lower.source);
            opaque(empty);
            empty.setTrackMatte(gate.layer(gate.numLayers), TrackMatteType.ALPHA_INVERTED);
            empty.blendingMode = BlendingMode.ALPHA_ADD;
            var shape = owner.layers.add(gate);
            shape.moveBefore(matte);
            matte.setTrackMatte(shape, TrackMatteType.ALPHA);
            shape.enabled = false;
            auxiliary(shape);
            var matteIndex = shape.index;
            owner.layers.precompose([matteIndex, matte.index], matte.name, true);
            matte = owner.layer(matteIndex);
        }
        crossfade(result, lower, matte);
        layer.remove();
    }

    function passKnockout(layer, mask, restore) {
        var owner = layer.containingComp, opacity = layer.opacity.value, lower = backdrop(layer);
        // A shallow hole above a deep one restores the pre-group backdrop
        // in the unfilled part of the hole, not transparent black.
        for (var i = 0; lower && i < restore.length; i++) {
            var cut = restore[i];
            if (!cut.hole) continue;
            var part = layer.source.layers.add(lower.source);
            part.moveBefore(cut.hole);
            var pos = layer.position.value, anchor = layer.anchorPoint.value;
            part.position.setValue([owner.width / 2 - pos[0] + anchor[0], owner.height / 2 - pos[1] + anchor[1]]);
            part.opacity.setValue(100 - cut.fill);
            part.setTrackMatte(cut.hole, TrackMatteType.ALPHA);
            cut.hole.enabled = true;
            part.blendingMode = BlendingMode.ALPHA_ADD;
        }
        if (!mask && opacity === 100) return;
        var indices = [layer.index];
        if (lower) {
            var copy = lower.duplicate();
            indices.push(copy.index);
        }
        layer.opacity.setValue(100);
        var name = layer.name, index = layer.index;
        owner.layers.precompose(indices, name, true);
        var result = owner.layer(index);
        var matte = mask ? owner.layers.add(mask) : owner.layers.addSolid([1, 1, 1], name + ' 透明度',
            owner.width, owner.height, owner.pixelAspect, owner.duration);
        matte.moveBefore(result);
        matte.opacity.setValue(opacity);
        crossfade(result, lower, matte);
    }

    function underlyingGray(layer, gray) {
        var owner = layer.containingComp;
        if (layer.index === owner.numLayers) return;
        var lower = owner.layer(layer.index + 1);
        if (lower.index < owner.numLayers || lower.locked || lower.collapseTransformation ||
            styleCompositing(lower) !== 'none') lower = backdrop(layer);
        if (!lower.enabled || lower.locked || layer.hasTrackMatte) return;
        var matte = lower.duplicate();
        matte.parent = lower;
        matte.moveBefore(layer);
        matte.name = layer.name + ' 下一图层';
        matte.opacity.expression = 'parent.active ? parent.transform.opacity : 0';
        // Invert twice so transparent backdrop pixels do not hide the folder.
        extractGray(matte, gray)(7).setValue(1);
        if (typeof layer.setTrackMatte === 'function') layer.setTrackMatte(matte, TrackMatteType.ALPHA_INVERTED);
        else layer.trackMatteType = TrackMatteType.ALPHA_INVERTED;
        auxiliary(matte);
        matte.enabled = false;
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
        function blendRange(layer, base, gray) {
            // A folder has no PSD footage carrying its ranges. For an isolated
            // stack, extract from its rendered pixels, including the clips.
            if (!layer.collapseTransformation) {
                extractGray(layer, gray);
                return;
            }
            var comp = layer.source;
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
            auxiliary(matte);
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
            var backdrops = [], separateMasks = false;
            for (var b = 0; b < layers.length; b++) {
                var src = layers[b].source, blend = src && state.ranges[src.id];
                if (src && (state.passCuts[src.id] || (blend && (blend.under || blend.composite || blend.pass)))) separateMasks = true;
            }
            for (var j = 0; j < layers.length; j++) {
                var layer = layers[j], s = layer.source;
                var list = (state.masks[maskKey(layer)] || []).slice(consumed);
                if (s instanceof CompItem) {
                    var range = state.ranges[s.id], bottomLayer = range && s.layer(s.numLayers);
                    var singleMask = list.length && state.independent[s.id] && layer.collapseTransformation;
                    var pass = state.passCuts[s.id];
                    if (pass && modern && layer.enabled && (pass.length || list.length || layer.opacity.value < 100)) {
                        if (c.id === comp.id) state.isolate = true;
                        walk(s, consumed + list.length);
                        backdrops.push({layer: layer, pass: pass, mask: list.length ? maskSource(list, c) : null});
                        if (list.length) used++;
                        list = [];
                    } else if (range && range.carrier) {
                        walk(s, consumed + list.length);
                    } else if (singleMask) {
                        // Normal artwork can composite first. Apply a soft mask just once
                        // to its summed alpha, including where opaque children overlap.
                        layer.collapseTransformation = false;
                        walk(s, consumed + list.length);
                        var stencil = s.layers.add(maskSource(list, s));
                        stencil.name = stencil.source.name;
                        stencil.blendingMode = BlendingMode.STENCIL_ALPHA;
                        auxiliary(stencil);
                        used++;
                        list = [];
                    } else if (layer.collapseTransformation) {
                        walk(s, consumed);
                        list = [];
                    } else walk(s, consumed + list.length);
                    if (range) {
                        if (range.carrier) {
                            if (c.id === comp.id && (range.destination || range.pass)) state.isolate = true;
                            if (state.passStacks.hasOwnProperty(s.id) && s.numLayers > 1 && !bottomLayer.locked) {
                                clipCoverage(isolateMatte(bottomLayer));
                            }
                            if (range.pass) {
                                backdrops.push({layer: layer, range: range, mask: list.length ? maskSource(list, c) : null});
                                list = [];
                            } else layer = folderBlend(layer, range, state);
                            used++;
                        } else if (range.native && bottomLayer.source instanceof FootageItem && !layer.collapseTransformation) {
                            if (range.composite && modern && layer.enabled && s.numLayers > 1 && !list.length) {
                                if (c.id === comp.id) state.isolate = true;
                                if (range.pair) used++;
                                backdrops.push({layer: layer, clips: bottomLayer, pair: range.pair});
                            } else clippedRange(layer, bottomLayer, range, state);
                        } else {
                            var rebuilt = state.passStacks.hasOwnProperty(s.id);
                            if ((range.coverage || (rebuilt && range.gray)) && s.numLayers > 1 && !layer.collapseTransformation &&
                                !bottomLayer.locked && (rebuilt || bottomLayer.source instanceof FootageItem)) {
                                clipCoverage(rebuilt ? isolateMatte(bottomLayer) : bottomLayer);
                            }
                            if (range.gray) blendRange(layer, bottomLayer, range.gray);
                            if (range.under) {
                                if (c.id === comp.id) state.isolate = true;
                                backdrops.push({layer: layer, gray: range.under});
                            }
                        }
                    }
                }
                var cut = state.knockouts && state.knockouts[maskKey(layer)];
                if (cut && !list.length) {
                    if (c.id === comp.id || cut.pass) state.isolate = true;
                    knockout(layer, cut);
                }
                if (clipBase && layer !== clipBase) {
                    var visible = clipBase.enabled;
                    layer.preserveTransparency = false;
                    if (modern) layer.setTrackMatte(clipBase, TrackMatteType.ALPHA);
                    else {
                        var duplicate = clipBase.duplicate();
                        duplicate.moveBefore(layer); duplicate.enabled = false; auxiliary(duplicate);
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
                    auxiliary(plate);
                    if (modern && !separateMasks) { plate.moveToEnd(); plates[source.id] = plate; }
                    else plate.moveBefore(layer);
                }
                if (modern) layer.setTrackMatte(plate, TrackMatteType.ALPHA);
                else layer.trackMatteType = TrackMatteType.ALPHA;
                plate.enabled = false;
                used++;
            }
            for (var k = backdrops.length - 1; k >= 0; k--) {
                var task = backdrops[k];
                if (task.range) {
                    var outer = folderBlend(task.layer, task.range, state);
                    if (task.mask) {
                        var plate = c.layers.add(task.mask);
                        plate.moveBefore(outer);
                        if (modern) outer.setTrackMatte(plate, TrackMatteType.ALPHA);
                        else outer.trackMatteType = TrackMatteType.ALPHA;
                        plate.enabled = false;
                        auxiliary(plate);
                    }
                    continue;
                }
                if (task.pass) { passKnockout(task.layer, task.mask, task.pass); continue; }
                if (task.clips) { independentClips(task.layer, task.clips, task.pair, state); continue; }
                underlyingGray(isolateMatte(task.layer), task.gray);
            }
        }
        if (state.protectBackground) {
            var foreground = [];
            for (var i = 1; i < comp.numLayers; i++) foreground.push(i);
            comp.layers.precompose(foreground, comp.name, true);
        }
        walk(comp, 0);
        return used;
    }

    return {prepare: prepare, capture: capture, apply: apply, connect: connect, restoreChannelInputs: restoreChannelInputs};
})();
