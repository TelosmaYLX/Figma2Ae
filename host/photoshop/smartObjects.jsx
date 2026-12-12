/* Match placed layers while the native PSD tree is intact. Selection and
   clipping can subsequently move/copy layers; their footage IDs survive. */
var F2APhotoshopSmartObjects = (function () {
    function capture(comp, instances) {
        var sources = {}, missed = 0;
        for (var i = 0; i < instances.length; i++) {
            var spec = instances[i], owner = comp, layer, offset = [0, 0];
            for (var j = 0; j < spec.path.length; j++) {
                var step = spec.path[j];
                layer = owner instanceof CompItem && step[0] <= owner.numLayers && owner.layer(step[0]);
                if (!layer || (!step[2] && layer.name !== step[1])) { layer = null; break; }
                owner = layer.source;
                if (j + 1 < spec.path.length) {
                    var pos = layer.position.value, anchor = layer.anchorPoint.value;
                    offset[0] += pos[0] - anchor[0];
                    offset[1] += pos[1] - anchor[1];
                }
            }
            if (layer && layer.source instanceof FootageItem) sources[layer.source.id] = {spec: spec, offset: offset};
            else missed++;
        }
        return {sources: sources, missed: missed};
    }

    function apply(comp, captured, job, state, prepareNativeLayers) {
        var resources = job.resources, imported = {}, uprightComps = {}, used = {}, count = 0, skipped = job.skipped;
        var layouts = {};
        function locate(root, path) {
            var owner = root, layer = null;
            for (var i = 0; i < path.length; i++) {
                var step = path[i];
                layer = owner instanceof CompItem && step[0] <= owner.numLayers ? owner.layer(step[0]) : null;
                if (!layer || (!step[2] && layer.name !== step[1])) return null;
                owner = layer.source;
            }
            return layer;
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
        function getSource(index, folder) {
            if (imported.hasOwnProperty(index)) return imported[index];
            var asset = resources[index], item = null, previous = {};
            if (asset.layout && asset.layout.donor) {
                for (var i = 1; i <= app.project.numItems; i++) previous[app.project.item(i).id] = true;
            }
            try {
                var options = new ImportOptions(new File(File.encode(asset.file.replace(/\\/g, '/'))));
                options.sequence = false;
                options.importAs = asset.layered && options.canImportAs(ImportAsType.COMP_CROPPED_LAYERS) ?
                    ImportAsType.COMP_CROPPED_LAYERS : ImportAsType.FOOTAGE;
                item = app.project.importFile(options);
            } catch (error) { /* The native PSD layer retains the Photoshop rendering. */ }
            imported[index] = item;
            if (item) {
                item.parentFolder = folder;
                item.name = asset.name;
                if (item instanceof CompItem && asset.layout) {
                    layouts[index] = F2APhotoshopLayout.prepare(item, asset.layout, options.importAs, previous);
                }
                if (item instanceof CompItem && asset.feathers && asset.feathers.length) {
                    for (var f = 0; f < asset.feathers.length; f++) {
                        applyMaskFeather(locate(item, asset.feathers[f].path), asset.feathers[f].feather);
                    }
                }
            }
            return item;
        }
        function getUprightComp(index, source, hostComp) {
            if (source instanceof CompItem) return source;
            if (uprightComps.hasOwnProperty(index)) return uprightComps[index];
            var asset = resources[index];
            var uc = app.project.items.addComp(asset.name + ' \u539f\u56fe', source.width, source.height, 1,
                hostComp.duration, hostComp.frameRate);
            uc.parentFolder = source.parentFolder;
            var inner = uc.layers.add(source);
            inner.name = asset.name;
            inner.anchorPoint.setValue([source.width / 2, source.height / 2]);
            inner.position.setValue([source.width / 2, source.height / 2]);
            inner.scale.setValue([100, 100]);
            inner.rotation.setValue(0);
            inner.outPoint = uc.duration;
            uprightComps[index] = uc;
            return uc;
        }
        function replace(layer, record, root, layout) {
            var spec = record.spec, masks = layer.property('ADBE Mask Parade');
            if (masks.numProperties > (spec.mask ? 1 : 0)) return false;
            var source = getSource(spec.resource, layer.source.parentFolder);
            if (!source || Math.abs(source.width - spec.width) > 0.01 ||
                Math.abs(source.height - spec.height) > 0.01 || source.pixelAspect !== 1) return false;
            var targetSource = spec.skew ? getUprightComp(spec.resource, source, layer.containingComp) : source;
            var locked = layer.locked, end = layer.outPoint, original = layer;
            if (locked) layer.locked = false;
            try {
                var offset = layer.containingComp.id === root.id ? [0, 0] : record.offset;
                // Blend Ranges From Source belongs to the PSD footage. Sample a
                // live, placed view in its original pixel coordinates instead
                // of replacing that footage and losing its blending ranges.
                if (spec.ranged) {
                    var owner = layer.containingComp;
                    var view = app.project.items.addComp(layer.name, layer.width, layer.height,
                        owner.pixelAspect, owner.duration, owner.frameRate);
                    view.parentFolder = layer.source.parentFolder;
                    var pos = layer.position.value, anchor = layer.anchorPoint.value;
                    offset = [offset[0] + pos[0] - anchor[0], offset[1] + pos[1] - anchor[1]];
                    layer = view.layers.add(targetSource);
                    F2APhotoshopLayout.connect(original, view, layout, ' \u5185\u5bb9');
                } else layer.replaceSource(targetSource, false);
                layer.name = resources[spec.resource].name;
                layer.outPoint = end;
                layer.anchorPoint.setValue([targetSource.width / 2, targetSource.height / 2]);
                if (spec.skew) {
                    var ownerComp = layer.containingComp;
                    var existingParent = layer.parent;
                    var skewNull = ownerComp.layers.addNull();
                    skewNull.name = layer.name + ' \u503e\u659c';
                    skewNull.enabled = false;
                    skewNull.outPoint = end;
                    skewNull.anchorPoint.setValue([0, 0]);
                    skewNull.position.setValue([spec.position[0] - offset[0], spec.position[1] - offset[1]]);
                    skewNull.scale.setValue(spec.skew.scale);
                    skewNull.rotation.setValue(spec.skew.rotation);
                    var anchorLayer = layer;
                    if (layer.hasTrackMatte) {
                        if (layer.trackMatteLayer && layer.trackMatteLayer.index === layer.index - 1) {
                            anchorLayer = layer.trackMatteLayer;
                        } else if (typeof layer.setTrackMatte !== 'function' && layer.index > 1) {
                            anchorLayer = ownerComp.layer(layer.index - 1);
                        }
                    }
                    if (skewNull.index !== anchorLayer.index - 1) skewNull.moveBefore(anchorLayer);
                    if (existingParent) skewNull.parent = existingParent;
                    layer.parent = skewNull;
                    layer.position.setValue([0, 0]);
                    layer.scale.setValue([100, 100]);
                    layer.rotation.setValue(spec.rotation);
                } else {
                    layer.scale.setValue(spec.scale);
                    layer.rotation.setValue(spec.rotation);
                    layer.position.setValue([spec.position[0] - offset[0], spec.position[1] - offset[1]]);
                }
                if (spec.mask && !spec.ranged) {
                    var mask = masks.numProperties ? masks(1) : masks.addProperty('ADBE Mask Atom');
                    var shape = new Shape();
                    shape.vertices = spec.mask.vertices;
                    shape.inTangents = spec.mask.inTangents;
                    shape.outTangents = spec.mask.outTangents;
                    shape.closed = true;
                    mask.maskMode = MaskMode.ADD;
                    mask.inverted = spec.mask.inverted;
                    mask.property('ADBE Mask Shape').setValue(shape);
                    if (spec.mask.feather) mask.property('ADBE Mask Feather').setValue(spec.mask.feather);
                }
                var children = resources[spec.resource].children;
                if (!used[spec.resource] && children && source instanceof CompItem) {
                    skipped += children.skipped;
                    var inner = layouts[spec.resource];
                    var matched = capture(source, children.instances);
                    if (inner) {
                        prepareNativeLayers(source, {}, true);
                        F2APhotoshopLayout.capture(source, inner);
                        F2APhotoshopLayout.apply(source, inner);
                    }
                    expand(source, matched, inner || {});
                }
                used[spec.resource] = true;
            } finally { if (locked) original.locked = true; }
            return true;
        }
        function expand(root, matched, layout) {
            var seen = {};
            skipped += matched.missed;
            function visit(c) {
                if (seen[c.id]) return;
                seen[c.id] = true;
                var layers = [];
                for (var i = 1; i <= c.numLayers; i++) layers.push(c.layer(i));
                for (var j = 0; j < layers.length; j++) {
                    var layer = layers[j], s = layer.source;
                    if (s instanceof CompItem) visit(s);
                    else if (s && matched.sources[s.id]) {
                        if (layout.carriers && layout.carriers[layer.id]) continue;
                        // A separate clipping matte can reference the same
                        // placement as the visible layer. Count it only once.
                        var record = matched.sources[s.id];
                        var changed = replace(layer, record, root, layout);
                        if (!record.processed) {
                            if (changed) count++;
                            else skipped++;
                            record.processed = true;
                        }
                    }
                }
            }
            visit(root);
        }
        expand(comp, captured, state || {});
        var files = [];
        for (var i = 0; i < resources.length; i++) if (used[i]) files.push(i);
        return [count, skipped, files.join(',')];
    }

    function directories(projectFile) {
        var project = app.project, seen = {}, paths = ['folders'];
        if (!project || (project.file ? project.file.fsName : '') !== projectFile) return 'error\t' + encodeURIComponent('AE \u9879\u76ee\u5df2\u5207\u6362\u3002');
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (!(item instanceof FootageItem) || !item.file) continue;
            var dir = item.file.parent;
            var masks = /^PSD-[a-zA-Z0-9]{6}$/.test(dir.name) && /^Masks-[0-9a-f]{8}\.psd$/.test(item.file.name);
            if ((masks || /_\u667a\u80fd\u5bf9\u8c61\u7ec4$/.test(dir.displayName) || dir.displayName === 'Smart Objects') && !seen[dir.fsName]) {
                paths.push(encodeURIComponent(dir.fsName));
                seen[dir.fsName] = true;
            }
        }
        return paths.join('\t');
    }
    function reload(projectFile, files) {
        var project = app.project, paths = {};
        if (!project || (project.file ? project.file.fsName : '') !== projectFile) return 'error\t' + encodeURIComponent('AE \u9879\u76ee\u5df2\u5207\u6362\u3002');
        for (var i = 0; i < files.length; i++) paths[new File(File.encode(files[i].replace(/\\/g, '/'))).fsName] = true;
        for (var j = 1; j <= project.numItems; j++) {
            var item = project.item(j);
            if (item instanceof FootageItem && item.file && paths[item.file.fsName]) item.mainSource.reload();
        }
        return 'ok';
    }
    return {capture: capture, apply: apply, directories: directories, reload: reload};
})();
