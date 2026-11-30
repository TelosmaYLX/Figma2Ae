/* Photoshop → AE. All project changes for one send stay in one script evaluation. */
var F2APhotoshop = (function () {
    function activeComp(project) {
        var item = project && project.activeItem;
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

    function reply(kind, text, mode, count) {
        return [kind, encodeURIComponent(text), mode || '', count || 0].join('\t');
    }

    function items(project) {
        var result = {};
        for (var i = 1; i <= project.numItems; i++) result[project.item(i).id] = true;
        return result;
    }

    function addedItems(project, previous) {
        var result = [];
        for (var i = 1; i <= project.numItems; i++) {
            var item = project.item(i);
            if (!previous[item.id]) result.push(item);
        }
        return result;
    }

    function importAs(project, file, kind) {
        var options = new ImportOptions(file);
        if (!options.canImportAs(kind)) throw Error('AE 无法按所需方式导入 PSD。');
        options.importAs = kind;
        return project.importFile(options);
    }

    function byteCount(header) {
        return ((header.charCodeAt(0) * 256 + header.charCodeAt(1)) * 256 +
            header.charCodeAt(2)) * 256 + header.charCodeAt(3);
    }

    function renderData(file) {
        // The two frames use the same PNG encoder and output settings. Ignore metadata.
        file.encoding = 'BINARY';
        if (!file.open('r')) return null;
        var data = [], hasPixels = false;
        try {
            if (file.read(8) !== '\x89PNG\r\n\x1a\n') return null;
            while (!file.eof) {
                var header = file.read(8);
                if (header.length !== 8) break;
                var size = byteCount(header), type = header.substr(4);
                if (size + 4 > file.length - file.tell()) break;
                if (type === 'IEND') return hasPixels && size === 0 ? data.join('') : null;
                if (type === 'IDAT') hasPixels = true;
                if (type === 'IHDR' || type === 'PLTE' || type === 'tRNS' || type === 'IDAT') {
                    data.push(header, file.read(size));
                } else file.seek(size, 1);
                file.seek(4, 1);
            }
        } finally { file.close(); }
        return null;
    }

    function matchesPhotoshop(project, layered, composite, scratch) {
        var queue = project.renderQueue;
        // render() runs all queued items. Leave the user's queue alone.
        if (queue.rendering) return false;
        for (var i = 1; i <= queue.numItems; i++) if (queue.item(i).render) return false;
        var check, item;
        try {
            // Render both versions as consecutive frames of one job. AE can return
            // between queue items while the next item is still waiting to start.
            check = project.items.addComp('F2A Photoshop validation', layered.width, layered.height,
                layered.pixelAspect, 2 / 30, 30);
            check.renderer = layered.renderer;
            check.layers.add(layered).outPoint = check.frameDuration;
            var reference = check.layers.add(composite);
            reference.startTime = check.frameDuration;
            reference.inPoint = check.frameDuration;
            reference.outPoint = check.duration;

            item = queue.items.add(check);
            item.applyTemplate('_HIDDEN X-Factor');
            item.timeSpanStart = 0;
            item.timeSpanDuration = check.duration;
            var depth = project.bitsPerChannel === 8 ? 8 : 16;
            item.outputModule(1).applyTemplate('_HIDDEN X-Factor ' + depth);
            item.outputModule(1).file = new File(scratch + '/frame-[#####].png');
            queue.render();
            if (item.status !== RQItemStatus.DONE) return false;
            var frames = new Folder(scratch).getFiles('frame-*.png');
            if (frames.length !== 2) return false;
            var frame = renderData(frames[0]);
            return !!frame && frame === renderData(frames[1]);
        } catch (error) {
            // Without a verified match, the embedded Photoshop composite remains authoritative.
            return false;
        } finally {
            if (item) item.remove();
            if (check) check.remove();
        }
    }

    function canCopyLayers(source, destination) {
        if (source.width !== destination.width || source.height !== destination.height ||
            source.pixelAspect !== destination.pixelAspect) return false;
        for (var i = 1; i <= source.numLayers; i++) {
            var layer = source.layer(i);
            if (layer.parent || layer.hasTrackMatte || layer.isTrackMatte || layer.adjustmentLayer ||
                layer.collapseTransformation || layer.threeDLayer || layer.blendingMode !== BlendingMode.NORMAL) return false;
        }
        return true;
    }

    function fitTiming(project, previous, destination) {
        var fresh = addedItems(project, previous);
        for (var i = 0; i < fresh.length; i++) {
            var comp = fresh[i];
            if (!(comp instanceof CompItem)) continue;
            comp.frameRate = destination.frameRate;
            comp.duration = destination.duration;
            for (var j = 1; j <= comp.numLayers; j++) comp.layer(j).outPoint = destination.duration;
        }
    }

    function insertComp(comp, destination, inserts) {
        var layer = destination.layers.add(comp);
        inserts.push(layer);
        layer.position.setValue([comp.width / 2 + Math.floor((destination.width - comp.width) / 2),
            comp.height / 2 + Math.floor((destination.height - comp.height) / 2)]);
        return layer;
    }

    function removeAdded(project, before) {
        var fresh = addedItems(project, before);
        // Remove compositions before their source folders and footage.
        for (var i = fresh.length - 1; i >= 0; i--) {
            if (fresh[i] instanceof CompItem) fresh[i].remove();
        }
        fresh = addedItems(project, before);
        for (var j = fresh.length - 1; j >= 0; j--) {
            if (isValid(fresh[j])) fresh[j].remove();
        }
    }

    function receive(job) {
        var project = app.project, destination = activeComp(project);
        if (!project || projectFile(project) !== job.projectFile || (destination ? destination.id : 0) !== job.targetId) {
            return reply('error', 'AE 的目标已切换，请重新发送。');
        }
        var file = new File(job.file);
        var before = items(project), inserts = [], complete = false;
        app.beginUndoGroup('Photoshop → AE');
        app.beginSuppressDialogs();
        try {
            var layered = importAs(project, file, ImportAsType.COMP_CROPPED_LAYERS);
            if (!(layered instanceof CompItem) || !layered.numLayers) throw Error('PSD 没有可导入的图层。');
            var merged = importAs(project, file, ImportAsType.FOOTAGE);
            if (!(merged instanceof FootageItem) || merged.width !== layered.width || merged.height !== layered.height) {
                throw Error('PSD 的合成图与图层画布尺寸不一致。');
            }
            var composite = project.items.addComp(job.name, layered.width, layered.height, layered.pixelAspect, 10, 30);
            var pixels = composite.layers.add(merged);
            pixels.name = 'Photoshop 合成';
            var nativeMatch = matchesPhotoshop(project, layered, composite, job.scratch);
            var count = layered.numLayers;
            var result = layered, mode = 'layers';
            layered.name = job.name;
            if (nativeMatch) {
                composite.remove();
                merged.remove();
            } else {
                // The live layer version remains available without changing the Photoshop-rendered picture.
                layered.name = job.name + ' · PSD 图层';
                var editable = composite.layers.add(layered);
                editable.name = 'PSD 图层';
                editable.enabled = false;
                editable.moveToEnd();
                result = composite;
                mode = 'composite';
            }
            if (!destination) {
                destination = result;
                destination.frameRate = 30;
                destination.duration = 10;
                fitTiming(project, before, destination);
                destination.openInViewer();
            } else {
                fitTiming(project, before, destination);
                var needsGroupComp = job.group && (count !== 1 || !(layered.layer(1).source instanceof CompItem));
                if (nativeMatch && !needsGroupComp && canCopyLayers(layered, destination)) {
                    for (var i = layered.numLayers; i >= 1; i--) {
                        layered.layer(i).copyToComp(destination);
                        inserts.push(destination.layer(1));
                    }
                    layered.remove();
                } else {
                    insertComp(result, destination, inserts);
                    if (nativeMatch) mode = 'precomp';
                }
            }
            complete = true;
            return reply('ok', destination.name, mode, count);
        } catch (error) {
            return reply('error', error.message || String(error));
        } finally {
            try {
                if (!complete) {
                    for (var j = inserts.length - 1; j >= 0; j--) if (isValid(inserts[j])) inserts[j].remove();
                    removeAdded(project, before);
                }
            } finally {
                app.endSuppressDialogs(false);
                app.endUndoGroup();
            }
        }
    }

    return {target: target, receive: receive};
})();
