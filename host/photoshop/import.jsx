/* Photoshop → AE using After Effects' native PSD importer. */
var F2APhotoshop = (function () {
    function projectFile(project) {
        return project.file ? project.file.fsName : '';
    }

    function target() {
        var project = app.project;
        if (!project) return reply('error', '请先打开 AE 项目。');
        return ['target', 0, '', encodeURIComponent(projectFile(project))].join('\t');
    }

    function reply(kind, text, mode, count) {
        return [kind, encodeURIComponent(text), mode || '', count || 0].join('\t');
    }

    function receive(job) {
        var project = app.project;
        if (!project || projectFile(project) !== job.projectFile) {
            return reply('error', 'AE 项目已切换，请重新发送。');
        }
        try {
            var options = new ImportOptions(new File(job.file));
            var mode = ImportAsType[job.importAs || 'COMP_CROPPED_LAYERS'];
            if (!mode || !options.canImportAs(mode)) throw Error('AE 无法按所选方式导入 PSD。');
            options.importAs = mode;
            // importFile manages its own undo history and resets any script undo group.
            var item = project.importFile(options);
            if (mode === ImportAsType.FOOTAGE) return reply('ok', item.name, 'footage');
            item.openInViewer();
            return reply('ok', item.name, 'layers', item.numLayers);
        } catch (error) {
            return reply('error', error.message || String(error));
        }
    }

    return {target: target, receive: receive};
})();
