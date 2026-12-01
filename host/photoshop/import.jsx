/* Photoshop → AE using After Effects' native PSD importer. */
var F2APhotoshop = (function () {
    function activeComp(project) {
        var item = project.activeItem;
        return item instanceof CompItem ? item : null;
    }

    function projectFile(project) {
        return project.file ? project.file.fsName : '';
    }

    function target() {
        var project = app.project;
        if (!project) return reply('error', '请先打开 AE 项目。');
        var comp = activeComp(project);
        return ['target', comp ? comp.id : 0, encodeURIComponent(comp ? comp.name : ''),
            encodeURIComponent(projectFile(project))].join('\t');
    }

    function reply(kind, text, mode, count, shapes) {
        var fields = [kind, encodeURIComponent(text), mode || '', count || 0];
        if (shapes != null) fields.push(shapes);
        return fields.join('\t');
    }

    function projectItemIds(project) {
        var ids = {};
        for (var i = 1; i <= project.numItems; i++) ids[project.item(i).id] = true;
        return ids;
    }

    function removeImportedItems(project, previousIds) {
        var items = [];
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (!previousIds[item.id]) items.push(item);
        }
        for (var j = items.length - 1; j >= 0; j--) if (isValid(items[j])) items[j].remove();
    }

    function fitDuration(comp, duration) {
        comp.duration = duration;
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (layer.source instanceof CompItem) fitDuration(layer.source, duration);
            layer.outPoint = duration;
        }
    }

    function convertShapes(comp, shapeFile, cropped) {
        if (!shapeFile) return;
        try { return F2APhotoshopShapes.convert(comp, shapeFile, cropped); }
        catch (error) { return 0; } // The native PSD import can still be used.
    }

    function appendLayers(source, destination, job, cropped) {
        var count = source.numLayers;
        if (!count) throw Error('PSD 没有可导入的图层。');
        var before = destination.numLayers;
        var selected = destination.selectedLayers, selectedIndices = [];
        var shapes;
        for (var s = 0; s < selected.length; s++) selectedIndices.push(selected[s].index);
        // Start the undo group after importFile, which manages its own undo history.
        app.beginUndoGroup('添加 Photoshop 图层');
        try {
            shapes = convertShapes(source, job.shapeFile, cropped);
            fitDuration(source, destination.duration);
            // With an AE layer selected, copyToComp can insert above it instead of at the top.
            for (var n = 0; n < selectedIndices.length; n++) destination.layer(selectedIndices[n]).selected = false;
            for (var i = count; i >= 1; i--) source.layer(i).copyToComp(destination);
            for (var j = 1; j <= count; j++) {
                var original = source.layer(j), layer = destination.layer(j);
                if (original.parent) layer.setParentWithJump(destination.layer(original.parent.index));
                if (original.hasTrackMatte) {
                    if (typeof layer.setTrackMatte === 'function') {
                        var matte = original.trackMatteLayer;
                        var copiedMatte = destination.layer(matte.index);
                        layer.setTrackMatte(copiedMatte, original.trackMatteType);
                        copiedMatte.enabled = matte.enabled;
                    } else layer.trackMatteType = original.trackMatteType;
                }
            }
            // AE cannot copy parented layers inside this undo group. Link the new mattes after copying.
            if (job.groupMaskTag) F2APhotoshopGroupMasks.restore(destination, job.groupMaskTag, count);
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
        return reply('ok', destination.name, 'layers', destination.numLayers - before, shapes);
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
            var options = new ImportOptions(new File(job.file));
            var mode = ImportAsType[legacyActiveComp ? 'COMP_CROPPED_LAYERS' : (job.importAs || 'COMP_CROPPED_LAYERS')];
            if (!mode || !options.canImportAs(mode)) throw Error('AE 无法按所选方式导入 PSD。');
            options.importAs = mode;
            if (destination || job.groupMaskTag) previousIds = projectItemIds(project);
            var item = project.importFile(options);
            var cropped = mode === ImportAsType.COMP_CROPPED_LAYERS;
            if (destination) return appendLayers(item, destination, job, cropped);
            if (mode === ImportAsType.FOOTAGE) return reply('ok', item.name, 'footage');
            var shapes;
            if (job.shapeFile || job.groupMaskTag) {
                app.beginUndoGroup('处理 Photoshop 图层');
                try {
                    shapes = convertShapes(item, job.shapeFile, cropped);
                    if (job.groupMaskTag) F2APhotoshopGroupMasks.restore(item, job.groupMaskTag, item.numLayers);
                }
                finally { app.endUndoGroup(); }
            }
            item.openInViewer();
            return reply('ok', item.name, 'layers', item.numLayers, shapes);
        } catch (error) {
            if (previousIds) removeImportedItems(project, previousIds);
            return reply('error', error.message || String(error));
        }
    }

    return {target: target, receive: receive};
})();
