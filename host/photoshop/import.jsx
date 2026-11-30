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

    function reply(kind, text, count) {
        return [kind, encodeURIComponent(text), kind === 'ok' ? 'layers' : '', count || 0].join('\t');
    }

    function receive(job) {
        var project = app.project;
        if (!project || projectFile(project) !== job.projectFile) {
            return reply('error', 'AE 项目已切换，请重新发送。');
        }
        try {
            var options = new ImportOptions(new File(job.file));
            if (!options.canImportAs(ImportAsType.COMP_CROPPED_LAYERS)) throw Error('AE 无法按合成导入 PSD。');
            options.importAs = ImportAsType.COMP_CROPPED_LAYERS;
            // importFile manages its own undo history and resets any script undo group.
            var comp = project.importFile(options);
            comp.openInViewer();
            return reply('ok', comp.name, comp.numLayers);
        } catch (error) {
            return reply('error', error.message || String(error));
        }
    }

    return {target: target, receive: receive};
})();
