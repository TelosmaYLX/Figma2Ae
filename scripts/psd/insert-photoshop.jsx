(function (transferPath) {
    if (!app.documents.length) return '';

    var destination = app.activeDocument;
    var destinationName = destination.name;
    var previousDialogs = app.displayDialogs;
    var source = null;
    try {
        app.displayDialogs = DialogModes.NO;
        source = app.open(new File(transferPath));
        // Copy the full group in one operation, keeping its layer order, masks and positions.
        source.layerSets[0].duplicate(destination, ElementPlacement.PLACEATBEGINNING);
    } finally {
        try {
            if (source) {
                app.activeDocument = source;
                source.close(SaveOptions.DONOTSAVECHANGES);
                app.activeDocument = destination;
            }
        } finally {
            app.displayDialogs = previousDialogs;
        }
    }
    return destinationName;
}(arguments[0]));
