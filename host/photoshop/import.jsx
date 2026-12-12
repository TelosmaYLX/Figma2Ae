/* Photoshop → AE using After Effects' native PSD importer. */
var F2APhotoshop = (function () {
    function activeComp(project) {
        var item = project.activeItem;
        return item instanceof CompItem ? item : null;
    }

    function projectFile(project) {
        return project.file ? project.file.fsName : '';
    }

    function layerLibrary() {
        if (typeof ExternalObject === 'undefined') return null;
        if ($.global.f2aPhotoshopLayerLibrary === undefined) {
            var library = null;
            try {
                var file = new File(Folder.startup.fullName + '/Plug-ins/F2A/F2APhotoshopLayer.aex');
                if (file.exists) {
                    var candidate = new ExternalObject('lib:' + file.fsName);
                    if (candidate.available()) library = candidate;
                }
            } catch (error) {}
            $.global.f2aPhotoshopLayerLibrary = library;
        }
        return $.global.f2aPhotoshopLayerLibrary;
    }

    function target() {
        var project = app.project;
        if (!project) return reply('error', '请先打开 AE 项目。');
        var comp = activeComp(project);
        return ['target', comp ? comp.id : 0, encodeURIComponent(comp ? comp.name : ''),
            encodeURIComponent(projectFile(project)), layerLibrary() ? 1 : 0, project.numItems].join('\t');
    }

    function reply(kind, text, mode, count, shapes, masks, smart) {
        var fields = [kind, encodeURIComponent(text), mode || '', count || 0];
        if (shapes != null || masks != null || smart) fields.push(shapes || 0);
        if (masks != null || smart) fields.push(masks || 0);
        if (smart) fields = fields.concat(smart);
        return fields.join('\t');
    }

    function projectItemIds(project) {
        var ids = {};
        for (var i = 1; i <= project.numItems; i++) ids[project.item(i).id] = true;
        return ids;
    }

    function removeImportedItems(project, previousIds, kept) {
        var items = [];
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (!previousIds[item.id] && (!kept || !kept[item.id])) items.push(item);
        }
        for (var j = items.length - 1; j >= 0; j--) if (isValid(items[j])) items[j].remove();
    }

    function removeUnusedSourceItems(project, comp, previousIds) {
        var kept = {};
        function retain(item) {
            if (!item || item === project.rootFolder || previousIds[item.id] || kept[item.id]) return;
            kept[item.id] = true;
            retain(item.parentFolder);
            if (!(item instanceof CompItem)) return;
            for (var i = 1; i <= item.numLayers; i++) retain(item.layer(i).source);
        }
        retain(comp);
        removeImportedItems(project, previousIds, kept);
    }

    function importSubset(project, original, mode, subset, previousIds) {
        var library = layerLibrary();
        if (!library) return null;
        function sameSource() {
            return original.length === subset.size && Math.floor(original.modified.getTime() / 1000) === subset.modified;
        }
        try {
            if (!sameSource()) return null;
            var io = new ImportOptions(new File(File.encode(subset.file.replace(/\\/g, '/'))));
            io.importAs = mode;
            var comp = project.importFile(io);
            F2APhotoshopSourceLinks.retain(comp, subset.selection);
            if (comp.numLayers !== subset.layers.length) throw Error();
            for (var i = 0; i < subset.layers.length; i++) {
                var spec = subset.layers[i], layer = comp.layer(i + 1), source = layer.source;
                // retain verified the original names. Copying a child into a
                // comp with a namesake can make AE suffix its timeline name.
                if (!(source instanceof FootageItem)) throw Error();
                var width = source.width, height = source.height;
                if (!library.relink(original.fsName, source.id, spec.id, spec.index) ||
                    source.footageMissing || source.width !== width || source.height !== height) throw Error();
            }
            if (!sameSource()) throw Error();
            return comp;
        } catch (error) {
            // The destination has not been touched. Retry the native full-document import.
            removeImportedItems(project, previousIds);
            return null;
        }
    }

    function fitDuration(comp, duration, seen) {
        if (seen[comp.id]) return;
        seen[comp.id] = true;
        comp.duration = duration;
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (layer.source instanceof CompItem) fitDuration(layer.source, duration, seen);
            layer.outPoint = duration;
        }
    }

    function convertShapes(comp, shapeFile, cropped) {
        if (!shapeFile) return;
        try { return F2APhotoshopShapes.convert(comp, shapeFile, cropped); }
        catch (error) { return 0; } // The native PSD import can still be used.
    }

    function coversPrecomp(mask, source) {
        if (mask.maskMode !== MaskMode.ADD || mask.inverted || mask.maskOpacity.value !== 100 ||
            mask.maskExpansion.value !== 0) return false;
        var feather = mask.maskFeather.value, path = mask.maskPath.value, v = path.vertices;
        if (feather[0] || feather[1] || !path.closed || v.length !== 4) return false;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (var i = 0; i < 4; i++) {
            var x = v[i][0], y = v[i][1], prev = v[(i + 3) % 4], next = v[(i + 1) % 4];
            if (path.inTangents[i][0] || path.inTangents[i][1] || path.outTangents[i][0] || path.outTangents[i][1]) return false;
            if (!((prev[0] === x && prev[1] !== y && next[0] !== x && next[1] === y) ||
                  (prev[1] === y && prev[0] !== x && next[1] !== y && next[0] === x))) return false;
            minX = Math.min(minX, x); minY = Math.min(minY, y);
            maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
        return minX <= 0 && minY <= 0 && maxX >= source.width && maxY >= source.height;
    }

    function preserveFillOpacity(layer) {
        var styles = layer.property('ADBE Layer Styles');
        if (!styles || styles.enabled) return;
        var options = styles.property('ADBE Blend Options Group');
        if (!options || !options.enabled ||
            options('ADBE Adv Blend Group')('ADBE Layer Fill Opacity2').value === 100) return;
        // PS keeps Fill active when the master FX switch is off. AE puts Fill
        // under that switch, so leave blending options on and disable the styles individually.
        var locked = layer.locked;
        if (locked) layer.locked = false;
        try {
            styles.enabled = true;
            for (var i = 1; i <= styles.numProperties; i++) {
                var effect = styles(i);
                if (effect.matchName !== 'ADBE Blend Options Group' && effect.enabled) effect.enabled = false;
            }
        } finally { if (locked) layer.locked = true; }
    }

    function prepareNativeLayers(comp, seen, removeCoveringMasks) {
        if (seen[comp.id]) return;
        seen[comp.id] = true;
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i), source = layer.source;
            preserveFillOpacity(layer);
            if (!(source instanceof CompItem)) continue;
            prepareNativeLayers(source, seen, removeCoveringMasks);
            if (!removeCoveringMasks) continue;
            var masks = layer.property('ADBE Mask Parade');
            if (layer.collapseTransformation || masks.numProperties !== 1 || !coversPrecomp(masks(1), source)) continue;
            var locked = layer.locked;
            if (locked) layer.locked = false;
            try { masks(1).remove(); }
            finally { if (locked) layer.locked = true; }
        }
    }

    function prepareLayers(source, job, cropped, project, previousIds, state) {
        var shapes;
        var smart = job.smartObjects && F2APhotoshopSmartObjects.capture(source, job.smartObjects.instances);
        if (job.selection) {
            if (state) F2APhotoshopLayout.capture(source, state);
            if (!job.subsetRetained) F2APhotoshopSourceLinks.retain(source, job.selection);
        }
        prepareNativeLayers(source, {}, !job.selection);
        if (!job.selection) {
            shapes = convertShapes(source, job.shapeFile, cropped);
            if (state) {
                if (job.groupMaskTag) F2APhotoshopGroupMasks.collect(source, job.groupMaskTag, state.groups);
                F2APhotoshopLayout.capture(source, state);
            }
        }
        if (state) job.masksUsed = F2APhotoshopLayout.apply(source, state);
        if (smart) job.smartResult = F2APhotoshopSmartObjects.apply(source, smart, job.smartObjects, state || job, prepareNativeLayers);
        if (state || job.selection || smart) removeUnusedSourceItems(project, source, previousIds);
        return shapes;
    }

    function appendLayers(source, destination, job, cropped, project, previousIds, state) {
        var before = destination.numLayers;
        var selected = destination.selectedLayers, selectedIndices = [];
        var shapes;
        for (var s = 0; s < selected.length; s++) selectedIndices.push(selected[s].index);
        // Start the undo group after importFile, which manages its own undo history.
        app.beginUndoGroup('添加 Photoshop 图层');
        try {
            shapes = prepareLayers(source, job, cropped, project, previousIds, state);
            var count = source.numLayers;
            if (!count) throw Error('PSD 没有可导入的图层。');
            fitDuration(source, destination.duration, {});
            // With an AE layer selected, copyToComp can insert above it instead of at the top.
            for (var n = 0; n < selectedIndices.length; n++) destination.layer(selectedIndices[n]).selected = false;
            if (state && state.isolate) {
                // Silhouette Alpha and Alpha Add must never change existing
                // destination artwork. Keep this PSD's own blending boundary.
                var insertedLayer = destination.layers.add(source);
                insertedLayer.position.setValue([source.width / 2, source.height / 2]);
                return reply('ok', destination.name, 'layers', 1, shapes, job.masksUsed, job.smartResult);
            }
            var parents = {};
            for (var i = count; i >= 1; i--) {
                var from = source.layer(i);
                // AE rejects copying a parented layer inside an undo group.
                // The temporary source comp is removed after the copy.
                if (from.parent) {
                    parents[i] = from.parent.index;
                    from.setParentWithJump(null);
                }
                from.copyToComp(destination);
            }
            if ((state || job).channelInputs) F2APhotoshopLayout.restoreChannelInputs(state || job, source, destination);
            for (var j = 1; j <= count; j++) {
                var original = source.layer(j), layer = destination.layer(j);
                if (parents[j]) layer.setParentWithJump(destination.layer(parents[j]));
                if (original.hasTrackMatte) {
                    if (typeof layer.setTrackMatte === 'function') {
                        var matte = original.trackMatteLayer;
                        var copiedMatte = destination.layer(matte.index);
                        layer.setTrackMatte(copiedMatte, original.trackMatteType);
                        copiedMatte.enabled = matte.enabled;
                    } else layer.trackMatteType = original.trackMatteType;
                }
            }
            source.remove();
        } catch (error) {
            while (destination.numLayers > before) {
                var added = destination.layer(1);
                added.locked = false;
                added.remove();
            }
            throw error;
        } finally {
            try {
                var inserted = destination.numLayers - before;
                for (var k = 0; k < selectedIndices.length; k++) destination.layer(selectedIndices[k] + inserted).selected = true;
            } finally { app.endUndoGroup(); }
        }
        return reply('ok', destination.name, 'layers', destination.numLayers - before, shapes, job.masksUsed, job.smartResult);
    }

    function receive(job) {
        var project = app.project;
        if (!project || projectFile(project) !== job.projectFile) {
            return reply('error', 'AE 项目已切换，请重新发送。');
        }
        var destination, previousIds;
        var legacyActiveComp = job.importAs === 'ACTIVE_COMP';
        if (legacyActiveComp || job.compId) {
            destination = activeComp(project);
            if (!destination || destination.id !== job.compId) return reply('error', 'AE 当前合成已切换，请重新发送。');
        }
        try {
            var originalFile = new File(File.encode(job.file.replace(/\\/g, '/')));
            var options = new ImportOptions(originalFile);
            var mode = ImportAsType[legacyActiveComp ? 'COMP_CROPPED_LAYERS' : (job.importAs || 'COMP_CROPPED_LAYERS')];
            if (mode !== ImportAsType.FOOTAGE) previousIds = projectItemIds(project);
            var item = job.subset && importSubset(project, originalFile, mode, job.subset, previousIds);
            job.subsetRetained = !!item;
            if (!item) {
                if (!mode || !options.canImportAs(mode)) throw Error('AE 无法按所选方式导入 PSD。');
                options.importAs = mode;
                item = project.importFile(options);
            }
            if (!item) throw Error('AE 无法读取 PSD。');
            var cropped = mode === ImportAsType.COMP_CROPPED_LAYERS;
            if (mode === ImportAsType.FOOTAGE) return reply('ok', item.name, 'footage');
            var layout = job.layout || (job.groupMaskTag && {stacks: [], masks: []});
            var state = layout && F2APhotoshopLayout.prepare(item, layout, mode, previousIds);
            if (destination) return appendLayers(item, destination, job, cropped, project, previousIds, state);
            var shapes;
            app.beginUndoGroup('处理 Photoshop 图层');
            try {
                shapes = prepareLayers(item, job, cropped, project, previousIds, state);
                if (job.selection) item.name = job.name;
            }
            finally { app.endUndoGroup(); }
            item.openInViewer();
            return reply('ok', item.name, 'layers', item.numLayers, shapes, job.masksUsed, job.smartResult);
        } catch (error) {
            if (previousIds) removeImportedItems(project, previousIds);
            return reply('error', error.message || String(error));
        }
    }

    return {target: target, receive: receive};
})();
