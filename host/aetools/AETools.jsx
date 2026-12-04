#target aftereffects
#targetengine "AETools4_6_37"
"use strict";
var Types;
(function (Types) {
    var Unit;
    (function (Unit) {
        Unit[Unit["PX"] = 0] = "PX";
        Unit[Unit["REM"] = 1] = "REM";
        Unit[Unit["RPX"] = 2] = "RPX";
    })(Unit = Types.Unit || (Types.Unit = {}));
    var AtlasShape;
    (function (AtlasShape) {
        AtlasShape[AtlasShape["RECTANGLE"] = 0] = "RECTANGLE";
        AtlasShape[AtlasShape["ROW"] = 1] = "ROW";
        AtlasShape[AtlasShape["COLUMN"] = 2] = "COLUMN";
        AtlasShape[AtlasShape["PIXEL_SQUARE"] = 3] = "PIXEL_SQUARE";
    })(AtlasShape = Types.AtlasShape || (Types.AtlasShape = {}));
    var AnimType;
    (function (AnimType) {
        AnimType[AnimType["WEB"] = 0] = "WEB";
        AnimType[AnimType["COCOS"] = 1] = "COCOS";
        AnimType[AnimType["CANVAS"] = 2] = "CANVAS";
    })(AnimType = Types.AnimType || (Types.AnimType = {}));
    var ExportType;
    (function (ExportType) {
        ExportType[ExportType["SINGLE"] = 0] = "SINGLE";
        ExportType[ExportType["MULTI_IN_PROJECT"] = 1] = "MULTI_IN_PROJECT";
        ExportType[ExportType["MULTI_IN_COMPOUND"] = 2] = "MULTI_IN_COMPOUND";
    })(ExportType = Types.ExportType || (Types.ExportType = {}));
    var SaveImageType;
    (function (SaveImageType) {
        SaveImageType[SaveImageType["COPY"] = 0] = "COPY";
        SaveImageType[SaveImageType["SAVE_FROM_PSD"] = 1] = "SAVE_FROM_PSD";
        SaveImageType[SaveImageType["SAVE_FROM_COMP"] = 2] = "SAVE_FROM_COMP";
    })(SaveImageType = Types.SaveImageType || (Types.SaveImageType = {}));
    var PropertyName;
    (function (PropertyName) {
        PropertyName["AnchorPoint"] = "anchorPoint";
        PropertyName["Position"] = "position";
        PropertyName["XRotation"] = "xRotation";
        PropertyName["YRotation"] = "yRotation";
        PropertyName["ZRotation"] = "zRotation";
        PropertyName["Scale"] = "scale";
        PropertyName["Opacity"] = "opacity";
    })(PropertyName = Types.PropertyName || (Types.PropertyName = {}));
})(Types || (Types = {}));
var AEUtils;
(function (AEUtils) {
    var SPRITE_LENGTH_OF_SIDE_LIMIT = 30000;
    var AtlasShape = Types.AtlasShape;
    var SaveImageType = Types.SaveImageType;
    function getSelectedLayersFromCompound() {
        var mainComp = app.project.activeItem;
        if (mainComp == null) {
            throw new Error(Utils.err(500, '请先确保AE文件已打开并且合层窗口处于激活状态'));
        }
        if (!(mainComp instanceof CompItem) || mainComp.selectedLayers.length == 0) {
            throw new Error(Utils.err(501, '请在合成中先选中相应图层'));
        }
        var newLayers = [];
        for (var _i = 0, _a = mainComp.selectedLayers; _i < _a.length; _i++) {
            var selectedLayer = _a[_i];
            if (selectedLayer instanceof AVLayer) {
                newLayers.push(selectedLayer);
            }
        }
        return newLayers;
    }
    AEUtils.getSelectedLayersFromCompound = getSelectedLayersFromCompound;
    function removeAllMarkers(layer, includeEmptyMarker) {
        if (!layer.marker)
            return;
        for (var i = layer.marker.numKeys; i > 0; i--) {
            if (!includeEmptyMarker) {
                if (layer.marker.keyValue(i).comment.length == 0) {
                    continue;
                }
            }
            layer.marker.removeKey(i);
        }
    }
    AEUtils.removeAllMarkers = removeAllMarkers;
    function removeAllEventMarkers() {
        var activeItem = app.project.activeItem;
        if (!activeItem.markerProperty)
            return;
        for (var i = activeItem.markerProperty.numKeys; i > 0; i--) {
            activeItem.markerProperty.removeKey(i);
        }
    }
    AEUtils.removeAllEventMarkers = removeAllEventMarkers;
    function addMarker(time, layer, markerContent) {
        removeAllMarkers(layer, false);
        var myMarker = new MarkerValue(markerContent);
        layer.marker.setValueAtTime(time, myMarker);
    }
    AEUtils.addMarker = addMarker;
    function addEventMarker(markerContent) {
        var myMarker = new MarkerValue(markerContent);
        var activeItem = app.project.activeItem;
        activeItem.markerProperty.setValueAtTime(activeItem.time, myMarker);
    }
    AEUtils.addEventMarker = addEventMarker;
    function generateBigSpriteData(srcComp, spriteInfo, layerImgInfo, atlasShape) {
        var spriteName = "sprite_".concat(spriteInfo.name, ".png");
        var srcWidth = srcComp.width;
        var srcHeight = srcComp.height;
        var frameNum = spriteInfo.allSpriteNum;
        if (spriteInfo.eachSpriteNum.length > 1) {
            frameNum = 0;
            for (var i = 0; i < spriteInfo.eachSpriteNum.length; i++) {
                if (i % 2 == 0) {
                    frameNum += spriteInfo.eachSpriteNum[i];
                }
            }
        }
        var frameDuration = spriteInfo.spriteDuration;
        var duration = spriteInfo.duration;
        var maxColumn = Math.floor(SPRITE_LENGTH_OF_SIDE_LIMIT / srcWidth);
        var maxRaw = Math.floor(SPRITE_LENGTH_OF_SIDE_LIMIT / srcHeight);
        var column = frameNum;
        var raw = 1;
        if (!frameNum || frameNum <= 0) {
            frameNum = 1;
            column = 1;
            raw = 1;
        }
        if (atlasShape == AtlasShape.RECTANGLE) {
            var sqrtFrameNum = Math.sqrt(frameNum);
            column = Math.ceil(sqrtFrameNum);
            raw = Math.ceil(frameNum / column);
        }
        else if (atlasShape == AtlasShape.COLUMN) {
            column = 1;
            raw = frameNum;
        }
        else if (atlasShape == AtlasShape.PIXEL_SQUARE) {
            var target = Math.sqrt(frameNum * srcHeight / srcWidth);
            if (!isFinite(target) || target <= 0) {
                target = 1;
            }
            var clampedTarget = Math.max(1, Math.min(maxColumn, target));
            var startColumn = Math.max(1, Math.floor(clampedTarget) - 8);
            var endColumn = Math.min(maxColumn, Math.ceil(clampedTarget) + 8);
            var bestColumn = 0;
            var bestRaw = 0;
            var bestRatio = Number.POSITIVE_INFINITY;
            var bestArea = Number.POSITIVE_INFINITY;
            for (var c = startColumn; c <= endColumn; c++) {
                var r = Math.ceil(frameNum / c);
                if (r > maxRaw) {
                    continue;
                }
                var w = srcWidth * c;
                var h = srcHeight * r;
                var ratio = w > h ? (w / h) : (h / w);
                var area = w * h;
                if (ratio < bestRatio || (ratio === bestRatio && area < bestArea)) {
                    bestRatio = ratio;
                    bestArea = area;
                    bestColumn = c;
                    bestRaw = r;
                }
            }
            if (bestColumn > 0) {
                column = bestColumn;
                raw = bestRaw;
            }
            else {
                var sqrtFrameNum = Math.sqrt(frameNum);
                column = Math.ceil(sqrtFrameNum);
                raw = Math.ceil(frameNum / column);
            }
        }
        if (column > maxColumn || raw > maxRaw) {
            column = maxColumn;
            raw = Math.ceil(frameNum / column);
            if (raw > maxRaw) {
                throw new Error(Utils.err(502, "\u5408\u6210\uFF08".concat(srcComp.name, "\uFF09\u751F\u6210\u96EA\u78A7\u56FE\u65F6\u8D85\u8FC73\u4E07\u50CF\u7D20\u5C3A\u5BF8\uFF0C\u65E0\u6CD5\u5BFC\u51FA")));
            }
        }
        var cssImagePath = "../".concat(Utils.IMG_DIR, "/").concat(spriteName);
        var eachSpriteNum = spriteInfo.eachSpriteNum;
        return { cssImagePath: cssImagePath, spriteName: spriteName, duration: duration, frameDuration: frameDuration, eachSpriteNum: eachSpriteNum, column: column, raw: raw, spriteInfo: spriteInfo, layerImgInfo: layerImgInfo };
    }
    AEUtils.generateBigSpriteData = generateBigSpriteData;
    function saveBigSprite(srcComp, filePath, cssSpriteInfo) {
        var srcWidth = srcComp.width;
        var srcHeight = srcComp.height;
        var compW = srcWidth * cssSpriteInfo.column;
        var compH = srcHeight * cssSpriteInfo.raw;
        if (compW > 4096 || compH > 4096) {
            alert(Utils.err(503, "\u8001\u5927\u8001\u5927\uFF0C\u5E8F\u5217\u5E27\u6709\u70B9big\uFF0C\u5C3A\u5BF8\u8D85\u8FC74K\u4E86\uFF0C\u5EFA\u8BAE\u68C0\u67E5\u4E0B".concat(srcComp.name, "\u5408\u6210\u3002")));
        }
        var tempComp = addTempComp('', compW, compH, 1, cssSpriteInfo.duration, 1 / cssSpriteInfo.frameDuration);
        tempComp.openInViewer();
        var posExp = "var columns = ".concat(cssSpriteInfo.column, ";\nvar rows = ").concat(cssSpriteInfo.raw, ";\nvar x,y;\nif(index % columns == 0) {\n    x = thisLayer.width * (columns-0.5);\n} else {\n    x = thisLayer.width * (index%columns-0.5);\n}\ny = thisLayer.height * (Math.ceil(index / columns) - 0.5);\n[x, y]");
        var activeItem = app.project.activeItem;
        if (activeItem && activeItem instanceof CompItem) {
            activeItem.layers.add(srcComp);
            var currentLayer = activeItem.layer(activeItem.layers.length);
            currentLayer.position.expression = posExp;
            currentLayer.stretch = cssSpriteInfo.layerImgInfo.stretch;
            currentLayer.startTime = cssSpriteInfo.layerImgInfo.startTime;
            currentLayer.inPoint = cssSpriteInfo.layerImgInfo.inPoint;
            currentLayer.outPoint = cssSpriteInfo.layerImgInfo.outPoint;
            currentLayer.startTime = -cssSpriteInfo.spriteInfo.startTime;
            var currentStartTime = currentLayer.startTime;
            for (var i = 0; i < cssSpriteInfo.spriteInfo.eachSpriteNum.length; i++) {
                if (i % 2 == 0) {
                    var num = cssSpriteInfo.spriteInfo.eachSpriteNum[i];
                    if (i == 0) {
                        num--;
                    }
                    for (var j = 0; j < num; j++) {
                        currentStartTime -= cssSpriteInfo.frameDuration;
                        currentLayer.duplicate();
                        currentLayer = activeItem.layer(activeItem.layers.length);
                        currentLayer.startTime = currentStartTime;
                    }
                }
                else {
                    currentStartTime -= cssSpriteInfo.spriteInfo.eachSpriteNum[i] * cssSpriteInfo.frameDuration;
                }
            }
        }
        savePNG(tempComp, filePath);
        tempComp.remove();
    }
    AEUtils.saveBigSprite = saveBigSprite;
    function generateSpriteImagesData(spriteInfo, layerImgInfo) {
        var spriteName = 'sprite_' + spriteInfo.name;
        var imagePartPath = "".concat(Utils.IMG_DIR, "/").concat(spriteName, "_");
        var spriteNames = [];
        var currentIndex = 0;
        for (var i = 0; i < spriteInfo.eachSpriteNum.length; i++) {
            var spriteNum = spriteInfo.eachSpriteNum[i];
            var recordPath = i % 2 == 0;
            for (var j = 0; j < spriteNum; j++) {
                var spritePath = imagePartPath + fixedLengthNum(currentIndex, 4) + '.png';
                if (!recordPath) {
                    spritePath = '';
                }
                spriteNames.push(spritePath);
                currentIndex++;
            }
        }
        return { spriteNames: spriteNames, spriteInfo: spriteInfo, layerImgInfo: layerImgInfo };
    }
    AEUtils.generateSpriteImagesData = generateSpriteImagesData;
    function saveSpriteImages(srcComp, jsonImageInfo, theLocation) {
        var imagePartPath = "".concat(theLocation, "/sprite_").concat(jsonImageInfo.spriteInfo.name, "_");
        var firstImageFile = new File(imagePartPath + '0000.png');
        if (firstImageFile.exists) {
            return;
        }
        var tempComp = addTempComp('', srcComp.width, srcComp.height, 1, jsonImageInfo.spriteInfo.duration, 1 / jsonImageInfo.spriteInfo.spriteDuration);
        tempComp.openInViewer();
        tempComp.layers.add(srcComp);
        var layer = tempComp.layer(1);
        layer.stretch = jsonImageInfo.layerImgInfo.stretch;
        layer.startTime = jsonImageInfo.layerImgInfo.startTime;
        layer.inPoint = jsonImageInfo.layerImgInfo.inPoint;
        layer.outPoint = jsonImageInfo.layerImgInfo.outPoint;
        layer.startTime = -jsonImageInfo.spriteInfo.startTime;
        savePNG(tempComp, imagePartPath + '[####].png', jsonImageInfo.spriteInfo.duration);
        tempComp.remove();
        var currentIndex = 0;
        for (var i = 0; i < jsonImageInfo.spriteInfo.eachSpriteNum.length; i++) {
            var spriteNum = jsonImageInfo.spriteInfo.eachSpriteNum[i];
            var recordPath = i % 2 == 0;
            for (var j = 0; j < spriteNum; j++) {
                if (!recordPath) {
                    var spritePath = imagePartPath + fixedLengthNum(currentIndex, 4) + '.png';
                    var spriteFile = new File(spritePath);
                    if (spriteFile.exists) {
                        spriteFile.remove();
                    }
                }
                currentIndex++;
            }
        }
    }
    AEUtils.saveSpriteImages = saveSpriteImages;
    function fixedLengthNum(num, length) {
        return (Array(length).join('0') + num).slice(-length);
    }
    function generateSingleImageData(footageItem, spriteName) {
        var srcFile = footageItem.file;
        if (srcFile && srcFile.exists) {
            var cssImageInfo = void 0;
            if (hasExtension(srcFile.fullName, '.psd') || hasExtension(srcFile.fullName, '.psb')) {
                cssImageInfo = {
                    cssImagePath: "../".concat(Utils.IMG_DIR, "/").concat(spriteName, ".png"),
                    spriteName: "".concat(spriteName, ".png"),
                    saveImageType: SaveImageType.SAVE_FROM_PSD
                };
            }
            else {
                var newFileName = Utils.convertNameToNormal(srcFile.displayName);
                var pointIndex = srcFile.fullName.lastIndexOf('.');
                if (pointIndex > 0) {
                    var extension = srcFile.fullName.substring(pointIndex);
                    newFileName = newFileName + extension;
                }
                cssImageInfo = {
                    cssImagePath: "../".concat(Utils.IMG_DIR, "/").concat(newFileName),
                    spriteName: newFileName,
                    saveImageType: SaveImageType.COPY
                };
            }
            return cssImageInfo;
        }
    }
    AEUtils.generateSingleImageData = generateSingleImageData;
    function copySingleImage(footageItem, filePath) {
        var srcFile = footageItem.file;
        if (srcFile && srcFile.exists) {
            srcFile.copy(filePath);
        }
    }
    AEUtils.copySingleImage = copySingleImage;
    function generateSingleFrameData(spriteName, startTime, frameRate, layerImgInfo) {
        return {
            cssImagePath: "../".concat(Utils.IMG_DIR, "/").concat(spriteName, ".png"),
            spriteName: "".concat(spriteName, ".png"),
            saveImageType: SaveImageType.SAVE_FROM_COMP,
            startTime: startTime,
            frameRate: frameRate,
            layerImgInfo: layerImgInfo
        };
    }
    AEUtils.generateSingleFrameData = generateSingleFrameData;
    function saveFrameAsPng(item, path, cssImageInfo) {
        var tempComp = addTempComp('', item.width, item.height, 1, 1, cssImageInfo.frameRate);
        tempComp.openInViewer();
        tempComp.layers.add(item);
        var currentLayer = app.project.activeItem.layer(1);
        var layerImgInfo = cssImageInfo.layerImgInfo;
        currentLayer.stretch = layerImgInfo.stretch;
        currentLayer.startTime = layerImgInfo.startTime;
        currentLayer.inPoint = layerImgInfo.inPoint;
        currentLayer.outPoint = layerImgInfo.outPoint;
        currentLayer.startTime = -cssImageInfo.startTime;
        savePNG(tempComp, path);
        tempComp.remove();
    }
    AEUtils.saveFrameAsPng = saveFrameAsPng;
    function addTempComp(compName, compW, compH, pixelAspect, duration, frameRate) {
        if (compName == '') {
            compName = 'TempComp';
        }
        if (compW < 4) {
            compW = 4;
        }
        if (compH < 4) {
            compH = 4;
        }
        return app.project.items.addComp(compName, compW, compH, pixelAspect, duration, frameRate);
    }
    function savePsdAsPng(item, filePath) {
        var tempComp = addTempComp('', item.width, item.height, 1, 1, 10);
        tempComp.openInViewer();
        tempComp.layers.add(item);
        savePNG(tempComp, filePath);
        tempComp.remove();
    }
    AEUtils.savePsdAsPng = savePsdAsPng;
    function scaleLayerSourceIntoImage(layer, scale) {
        var _a, _b;
        var source = layer.source;
        var filePath = '';
        var layerName = layer.name;
        if (source instanceof FootageItem && source.file) {
            filePath = source.file.parent.fsName;
        }
        else if (source instanceof CompItem) {
            var tempPath = (_b = (_a = app.project.file) === null || _a === void 0 ? void 0 : _a.parent) === null || _b === void 0 ? void 0 : _b.fsName;
            if (tempPath) {
                filePath = tempPath;
            }
            else {
                throw new Error(Utils.err(512, '请先保存当前项目'));
            }
        }
        else {
            throw new Error(Utils.err(513, '该图层不能缩放为图片'));
        }
        var newFilePath = Utils.getUnExistFilePath(filePath, layerName);
        var tempComp = addTempComp('', Math.round(source.width * scale), Math.round(source.height * scale), 1, 1, 15);
        tempComp.openInViewer();
        var newLayer = tempComp.layers.add(source);
        newLayer.scale.setValue([scale * 100, scale * 100]);
        AEUtils.savePNG(tempComp, newFilePath);
        tempComp.remove();
        var newSource = app.project.importFile(new ImportOptions(new File(newFilePath)));
        if (newSource instanceof FootageItem) {
            layer.replaceSource(newSource, false);
        }
        layer.name = layerName;
    }
    AEUtils.scaleLayerSourceIntoImage = scaleLayerSourceIntoImage;
    function scaleLayerIntoLayer(layer, scale) {
        var source = layer.source;
        if (source instanceof CompItem) {
            var compItem = addTempComp(source.name, Math.round(source.width * scale), Math.round(source.height * scale), source.pixelAspect, source.duration, source.frameRate);
            var newLayer = compItem.layers.add(source);
            newLayer.scale.setValue([scale * 100, scale * 100]);
            layer.replaceSource(compItem, false);
            if (layer.scale.numKeys > 0) {
                for (var key = 1; key <= layer.scale.numKeys; key++) {
                    var scaleValue = layer.scale.keyValue(key);
                    layer.scale.setValueAtKey(key, [scaleValue[0] / scale, scaleValue[1] / scale]);
                }
            }
            else {
                var scaleValue = layer.scale.value;
                layer.scale.setValue([scaleValue[0] / scale, scaleValue[1] / scale]);
            }
        }
        else {
            throw new Error(Utils.err(514, '该操作只使用于图层，如果需要缩放图片，请使用“转为半大小图片”'));
        }
    }
    AEUtils.scaleLayerIntoLayer = scaleLayerIntoLayer;
    function savePNG(theComp, theLocation, duration) {
        var _a;
        if (duration === void 0) { duration = undefined; }
        var res = [1, 1];
        if (theComp.resolutionFactor[0] != 1 || theComp.resolutionFactor[1] != 1) {
            res = theComp.resolutionFactor;
            theComp.resolutionFactor = [1, 1];
        }
        var renderQueue = app.project.renderQueue;
        renderQueue.showWindow(false);
        var renderQueueBackup = storeRenderQueue();
        theComp.openInViewer();
        app.executeCommand(2104);
        var renderItem = renderQueue.item(renderQueue.numItems);
        if (duration) {
            renderItem.timeSpanDuration = duration;
        }
        renderItem.render = true;
        var tmps = renderItem.outputModule(1).templates;
        var tpl = '_HIDDEN X-Factor 8 Premul';
        var hasTpl = false;
        for (var i = 0; i < tmps.length; i++) { if (tmps[i] === tpl) { hasTpl = true; break; } }
        if (!hasTpl) { for (var j = 0; j < tmps.length; j++) { if (tmps[j].toLowerCase().indexOf('png') >= 0) { tpl = tmps[j]; break; } } }
        renderItem.outputModule(1).applyTemplate(tpl);
        var locStr = String(theLocation);
        var outFile = (locStr.indexOf('[####]') >= 0) ? new File(locStr) : new File(new File(locStr).fsName);
        var parentFolder = outFile.parent;
        if (parentFolder && !parentFolder.exists) { parentFolder.create(); }
        if (outFile.name && outFile.name.indexOf('.') < 0) {
            outFile = new File(parentFolder.fsName + '/' + (theComp.name || 'image') + '.png');
        }
        renderItem.outputModule(1).file = outFile;
        renderQueue.render();
        renderItem.remove();
        $.sleep(500);
        restoreRenderQueue(renderQueueBackup);
        (_a = app.activeViewer) === null || _a === void 0 ? void 0 : _a.setActive();
        var activeItem = app.project.activeItem;
        if (activeItem && activeItem instanceof CompItem) {
            activeItem.resolutionFactor = res;
        }
    }
    AEUtils.savePNG = savePNG;
    function saveMp4(compItem, theLocation) {
        var renderQueue = app.project.renderQueue;
        renderQueue.showWindow(false);
        var renderQueueBackup = storeRenderQueue();
        compItem.openInViewer();
        app.executeCommand(2161);
        var renderItem = renderQueue.item(renderQueue.numItems);
        var templates = renderItem.outputModule(1).templates;
        var templateName = '';
        for (var _i = 0, templates_1 = templates; _i < templates_1.length; _i++) {
            var template = templates_1[_i];
            if (template.toLowerCase().indexOf('mp4') >= 0) {
                templateName = template;
                break;
            }
        }
        if (templateName.length > 0) {
            renderItem.outputModule(1).applyTemplate(templateName);
            var outFile = new File(new File(theLocation).fsName);
            var parentFolder = outFile.parent;
            if (parentFolder && !parentFolder.exists) { parentFolder.create(); }
            renderItem.outputModule(1).file = outFile;
            renderQueue.render();
            $.sleep(500);
        }
        renderItem.remove();
        restoreRenderQueue(renderQueueBackup);
    }
    AEUtils.saveMp4 = saveMp4;
    function storeRenderQueue() {
        var renderQueue = [];
        for (var p = 1; p <= app.project.renderQueue.numItems; p++) {
            if (app.project.renderQueue.item(p).status == RQItemStatus.RENDERING) {
                throw new Error(Utils.err(515, '有项目正在渲染中，请稍后再试'));
            }
            else if (app.project.renderQueue.item(p).status == RQItemStatus.QUEUED) {
                renderQueue.push(p);
                app.project.renderQueue.item(p).render = false;
            }
        }
        return renderQueue;
    }
    function restoreRenderQueue(renderQueue) {
        for (var q = 0; q < renderQueue.length; q++) {
            app.project.renderQueue.item(renderQueue[q]).render = true;
        }
    }
    function hasExtension(s, extension) {
        return s.lastIndexOf(extension) == s.length - extension.length;
    }
    function getCSSBlendingModeName(value) {
        switch (value) {
            case BlendingMode.NORMAL:
                return 'normal';
            case BlendingMode.ADD:
                return 'plus-lighter';
            case BlendingMode.OVERLAY:
                return 'overlay';
            case BlendingMode.MULTIPLY:
                return 'multiply';
            case BlendingMode.SCREEN:
                return 'screen';
            case BlendingMode.COLOR_DODGE:
                return 'color-dodge';
            default:
                return 'normal';
        }
    }
    AEUtils.getCSSBlendingModeName = getCSSBlendingModeName;
    function convertIntoNumberArray(value) {
        if (typeof value == 'number') {
            return [value];
        }
        else {
            if (value.length == 2) {
                return [value[0], value[1]];
            }
            else {
                return [value[0], value[1], value[2]];
            }
        }
    }
    AEUtils.convertIntoNumberArray = convertIntoNumberArray;
    function getEventsInfo(startTime, frameDuration) {
        var activeItem = app.project.activeItem;
        if (activeItem == null || !(activeItem instanceof CompItem) || activeItem.markerProperty.numKeys == 0)
            return [];
        var eventsInfo = [];
        var usedEventNames = {};
        for (var i = activeItem.markerProperty.numKeys; i > 0; i--) {
            var frames = Math.round((activeItem.markerProperty.keyTime(i) - startTime) / frameDuration);
            var rawComment = activeItem.markerProperty.keyValue(i).comment;
            // 事件描述保持中文：convertNameToNormal 会走 convertPYs 把整串转成拼音
            //（抽奖结果100 → choujiangjieguo100），而这条描述是给开发看的，拼音化后对不上标注原文。
            // 注意不能用 replace(/\W/g,'_')——\W 是 [^A-Za-z0-9_]，会把中文整串抹成下划线。
            // 只剔除真正不能在标识符里出现的字符（空白、标点、符号），中文等非 ASCII 全保留：
            // ES3/ES5 标识符规则是「非 ASCII 字符」一律合法，故 AETOOL_抽奖结果100 可用。
            // 用「白名单反转」而不是罗列危险字符：中文等非 ASCII 全部保留，只把
            // ASCII 里不能进标识符的字符换成下划线。这样既不会写进反引号（ExtendScript 是 ES3，
            // 没有模板字符串，反引号在它的词法分析里非法 → 抛 "SyntaxError: 应为:)"，整个引擎加载失败），
            // 也不会漏掉某个危险字符。V8 的 node --check 对反引号是宽容的，掩盖过这个错误。
            var eventName = 'AETOOL_' + String(rawComment).replace(/[^0-9A-Za-z_\u0080-\uFFFF]/g, '_');
            if (eventName.length > 50) {
                eventName = eventName.substr(0, 50);
            }
            // 属性名冲突保护：保留中文后区分度反而更高，但仍有两个不同描述清洗后同名的可能
            //（如"抽奖-结果"与"抽奖 结果"）。同名会在产物里生成两个同名函数，后者覆盖前者 →
            // 前一个事件被静默丢弃。这里顺延编号去重。
            if (usedEventNames[eventName]) {
                var dedupBase = eventName;
                var dedupIndex = 1;
                while (usedEventNames[eventName]) {
                    eventName = dedupBase + '_' + dedupIndex;
                    dedupIndex++;
                }
            }
            usedEventNames[eventName] = true;
            // 参与条件：图层「活动区间」内存在内容标记（comment 非空）。
            // 计数时标记被跳过（continue）不参与，故与导出事件一一对应、互不干扰。
            // layerNames 仅用于产物日志里提示"该事件由哪些图层触发"。
            var eventLayerNames = [];
            try {
                // 注意单位：keyTime 是「秒」，必须与 inPoint/outPoint（秒）比较。
                // 不能用上面的 frames——那是帧数（帧号），拿帧号比秒会恒定落空
                //（4067 帧 vs 10 秒），静默得到空图层列表。
                var evMarkerTime = activeItem.markerProperty.keyTime(i);
                for (var el = 1; el <= activeItem.numLayers; el++) {
                    var evLayer = activeItem.layer(el);
                    if (!evLayer || !evLayer.marker || evLayer.marker.numKeys == 0) continue;
                    if (evMarkerTime < evLayer.inPoint - 0.001 || evMarkerTime > evLayer.outPoint + 0.001) continue;
                    for (var em = 1; em <= evLayer.marker.numKeys; em++) {
                        var mComment = evLayer.marker.keyValue(em).comment;
                        if (mComment != null && String(mComment).replace(/\s+/g, "") !== "") {
                            if (Utils.isInArray(evLayer.name, eventLayerNames) == false) {
                                eventLayerNames.push(evLayer.name);
                            }
                            break;
                        }
                    }
                }
            }
            catch (eEventLayers) { }
            eventsInfo.push({
                frames: frames,
                eventName: eventName,
                // 描述原文（未加工），供产物里以注释/日志输出，开发可对照 AE 标注
                comment: rawComment,
                layerNames: eventLayerNames
            });
        }
        return eventsInfo;
    }
    AEUtils.getEventsInfo = getEventsInfo;
    function getMarkerSpriteInfo(layer) {
        for (var i = 1; i <= layer.marker.numKeys; i++) {
            var str = layer.marker.keyValue(i).comment;
            if (str.indexOf('Sprite:') == 0) {
                var content = str.substring('Sprite:'.length);
                var items = content.split(';');
                if (items.length >= 2) {
                    var frameNums = items[0].split('-');
                    var imageNum = [];
                    for (var _i = 0, frameNums_1 = frameNums; _i < frameNums_1.length; _i++) {
                        var frameNum = frameNums_1[_i];
                        imageNum.push(parseInt(frameNum));
                    }
                    var loop = items[1] == 'true';
                    var time = layer.marker.keyTime(i) - layer.startTime;
                    return {
                        imageNum: imageNum,
                        loop: loop,
                        time: time
                    };
                }
            }
        }
    }
    AEUtils.getMarkerSpriteInfo = getMarkerSpriteInfo;
    function getMarkerLoopInfo(layer) {
        var markerNum = layer.marker.numKeys;
        if (markerNum == 0)
            return;
        var startTime = Number.NaN;
        var endTime = Number.NaN;
        for (var i = 1; i <= layer.marker.numKeys; i++) {
            var str = layer.marker.keyValue(i).comment;
            if (str == 'Loop:Start') {
                startTime = layer.marker.keyTime(i);
            }
            else if (str == 'Loop:End') {
                endTime = layer.marker.keyTime(i);
            }
        }
        if (!isNaN(startTime)) {
            if (layer.inPoint > startTime || startTime >= layer.outPoint) {
                throw new Error(Utils.err(516, layer.source.name + ' 图层的循环开始时间必须在有效时间范围内'));
            }
            if (!isNaN(endTime)) {
                if (startTime >= endTime) {
                    throw new Error(Utils.err(517, layer.source.name + ' 图层的循环开始时间和结束时间设置错误，请修改'));
                }
                return { startTime: startTime, endTime: endTime };
            }
            else {
                return { startTime: startTime };
            }
        }
        else if (!isNaN(endTime)) {
            throw new Error(Utils.err(518, layer.source.name + ' 图层缺少循环开始时间设置'));
        }
    }
    AEUtils.getMarkerLoopInfo = getMarkerLoopInfo;
    function throwLayerError(layer, error) {
        throw new Error("\u5408\u6210\uFF08".concat(layer.containingComp.name, "\uFF09\u4E2D\u7684\u56FE\u5C42\uFF08").concat(layer.index, ": ").concat(layer.name, "\uFF09").concat(error));
    }
    AEUtils.throwLayerError = throwLayerError;
    function printValidLayerInfo(validLayerInfos, preString) {
        if (preString === void 0) { preString = ''; }
        for (var _i = 0, validLayerInfos_1 = validLayerInfos; _i < validLayerInfos_1.length; _i++) {
            var validLayerInfo = validLayerInfos_1[_i];
            if (validLayerInfo.layer) {
                $.writeln(preString + validLayerInfo.layer.name);
                if (validLayerInfo.subLayers) {
                    printValidLayerInfo(validLayerInfo.subLayers, preString + (validLayerInfo.isSubComp ? '====' : '----'));
                }
            }
        }
    }
    AEUtils.printValidLayerInfo = printValidLayerInfo;
    function isValidLayerExportAsImage(layerInfo) {
        // Bug19：文字/形状/空对象图层 source 为 null（AE 行为），直接访问 source.duration/mainSource 抛 "TypeError: null 不是对象"，加 null 守卫。
        return ((layerInfo.layer.source != null && layerInfo.layer.source.duration > 0 && layerInfo.markerSpriteInfo) ||
            (layerInfo.layer.source != null && layerInfo.layer.source.mainSource instanceof FileSource));
    }
    AEUtils.isValidLayerExportAsImage = isValidLayerExportAsImage;
    function getSpriteMarkerInfo(mainComp, layer, unExport) {
        var startTime = mainComp.workAreaStart;
        var endTime = mainComp.workAreaStart + mainComp.workAreaDuration;
        var frameDuration = mainComp.frameDuration;
        var layerInPoint = Math.min(layer.inPoint, layer.outPoint);
        var layerOutPoint = Math.max(layer.inPoint, layer.outPoint);
        startTime = Math.max(startTime, layerInPoint);
        endTime = Math.min(endTime, layerOutPoint);
        var duration = endTime - startTime;
        var markersFlagLength = Math.floor((duration + frameDuration / 2) / frameDuration);
        var markersFlag = new Array(markersFlagLength);
        for (var i = 0; i < markersFlag.length; i++) {
            markersFlag[i] = 0;
        }
        if (layer.marker) {
            for (var i = 1; i <= layer.marker.numKeys; i++) {
                if (layer.marker.keyValue(i).comment.length == 0) {
                    var time = layer.marker.keyTime(i);
                    var index = Math.ceil((time - startTime - frameDuration / 2) / frameDuration);
                    if (index >= 0 && index < markersFlagLength) {
                        markersFlag[index] = 1;
                    }
                }
            }
        }
        var exportFlag = unExport ? 0 : 1;
        var markerString = '';
        var lastFlagNum = 0;
        var lastFlag = -1;
        var markerInsertTime = startTime;
        for (var i = 0; i < markersFlagLength; i++) {
            var flag = markersFlag[i];
            if (lastFlag < 0) {
                if (flag == exportFlag) {
                    lastFlag = flag;
                    lastFlagNum++;
                }
                else {
                    markerInsertTime += frameDuration;
                }
            }
            else if (lastFlag == flag) {
                lastFlagNum++;
            }
            else {
                if (markerString.length == 0) {
                    markerString = '' + lastFlagNum;
                }
                else {
                    markerString += '-' + lastFlagNum;
                }
                lastFlag = flag;
                lastFlagNum = 1;
            }
        }
        if (markerString.length == 0) {
            markerString = '' + markersFlagLength;
            markerInsertTime = startTime;
        }
        else {
            if (lastFlagNum > 0) {
                if (lastFlag == exportFlag) {
                    markerString += '-' + lastFlagNum;
                }
            }
        }
        return { markerInsertTime: markerInsertTime, markerString: markerString };
    }
    AEUtils.getSpriteMarkerInfo = getSpriteMarkerInfo;
})(AEUtils || (AEUtils = {}));
var AEObject;
(function (AEObject) {
    var CompObj = (function () {
        function CompObj(mainComp) {
            this.compWidth = Math.round(mainComp.width);
            this.compHeight = Math.round(mainComp.height);
            this.workAreaStart = mainComp.workAreaStart;
            this.workAreaDuration = mainComp.workAreaDuration;
            this.workAreaEnd = this.workAreaStart + this.workAreaDuration;
            this.frameRate = mainComp.frameRate;
            this.frameDuration = mainComp.frameDuration;
        }
        return CompObj;
    }());
    AEObject.CompObj = CompObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var ExportFiles = (function () {
        function ExportFiles(mainComp, subFolderPath, customName) {
            this.mainComp = mainComp;
            this.subFolderPath = subFolderPath;
            this.imageLayers = [];
            this.compObj = new AEObject.CompObj(mainComp);
            this.customName = customName;
            this.validLayerInfos = [];
        }
        ExportFiles.prototype.exportFiles = function (exportPath, customName) { };
        ExportFiles.prototype.exportImages = function (exportPath) {
            var imageFolderPath;
            if (this.subFolderPath.length > 0) {
                if (this instanceof AEObject.ExportJsonFiles) {
                    imageFolderPath = exportPath + '/' + this.subFolderPath + '/' + Utils.IMG_DIR;
                }
                else {
                    imageFolderPath = exportPath + '/' + this.subFolderPath;
                    imageFolderPath = imageFolderPath.substring(0, imageFolderPath.lastIndexOf('/') + 1) + Utils.IMG_DIR;
                }
            }
            else {
                imageFolderPath = exportPath + '/' + Utils.IMG_DIR;
            }
            var folder = new Folder(new Folder(imageFolderPath).fsName);
            if (!folder.exists) {
                folder.create();
            }
            var actualPath = imageFolderPath;
            if (Utils.hasNonAscii(imageFolderPath)) {
                var staging = Folder.temp.fsName + '/aetools_imgs_' + (new Date().getTime());
                var stagingFolder = new Folder(staging);
                if (!stagingFolder.exists) { stagingFolder.create(); }
                actualPath = stagingFolder.fsName;
            }
            for (var _i = 0, _a = this.imageLayers; _i < _a.length; _i++) {
                var imageLayer = _a[_i];
                imageLayer.savePicture(imageFolderPath, actualPath);
            }
            if (actualPath !== imageFolderPath) {
                Utils.copyFolder(new Folder(actualPath), folder);
                Utils.removeFolder(new Folder(actualPath));
            }
        };
        ExportFiles.prototype.exportMp4 = function (exportPath) {
            var index = exportPath.lastIndexOf('/');
            if (index < 0) {
                index = exportPath.lastIndexOf('\\');
            }
            var videoName = exportPath.substring(index + 1);
            if (videoName.length == 0) {
                videoName = 'video';
            }
            var targetFilePath = "".concat(exportPath, "/").concat(videoName, ".mp4");
            var actualFilePath = targetFilePath;
            if (Utils.hasNonAscii(targetFilePath)) {
                var staging = Folder.temp.fsName + '/aetools_video_' + (new Date().getTime()) + '.mp4';
                actualFilePath = staging;
            }
            AEUtils.saveMp4(this.mainComp, actualFilePath);
            if (actualFilePath !== targetFilePath) {
                var src = new File(actualFilePath);
                var dst = new File(targetFilePath);
                if (src.exists) { src.copy(dst.fsName); src.remove(); }
            }
        };
        return ExportFiles;
    }());
    AEObject.ExportFiles = ExportFiles;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var LayerObj = (function () {
        function LayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration) {
            this.nodeName = '';
            this.layer = selectedLayer;
            this.workAreaStart = workAreaStart;
            this.workAreaEnd = workAreaEnd;
            this.frameDuration = frameDuration;
            this.name = this.getLayerName(selectedLayer);
            this.index = selectedLayer.index;
            this.inPoint = Math.min(selectedLayer.inPoint, selectedLayer.outPoint);
            this.outPoint = Math.max(selectedLayer.inPoint, selectedLayer.outPoint);
            this.startTime = Math.max(workAreaStart, this.inPoint);
            if (this.startTime < 0) {
                this.startTime = 0;
            }
            this.endTime = Math.min(workAreaEnd, this.outPoint);
            this.duration = this.endTime - this.startTime;
            this.loopSprite = false;
            this.blendingMode = AEUtils.getCSSBlendingModeName(selectedLayer.blendingMode);
            this.frameData = new AEObject.FrameData(selectedLayer);
        }
        LayerObj.prototype.getLayerName = function (selectedLayer) {
            // Bug19：文字图层/形状图层/空对象的 source 天然为 null（AE 行为），直接取 source.name 会抛 "TypeError: null 不是对象"，
            // 兜底用图层名（文字/形状图层在 getValidLayers 已明确报错，走到这里是空对象等支持类）。
            var sourceName = selectedLayer.source ? selectedLayer.source.name : selectedLayer.name;
            var symbolIndex = sourceName.indexOf('/');
            if (symbolIndex >= 0) {
                sourceName = sourceName.substring(0, symbolIndex);
            }
            symbolIndex = sourceName.indexOf('.');
            if (symbolIndex >= 0) {
                sourceName = sourceName.substring(0, symbolIndex);
            }
            if (sourceName.length == 0) {
                sourceName = selectedLayer.name;
            }
            sourceName = Utils.convertNameToNormal(sourceName);
            if (sourceName.length == 0) {
                sourceName = 'layer';
            }
            return sourceName;
        };
        LayerObj.prototype.getOriginalName = function () {
            return this.layer.name;
        };
        LayerObj.prototype.getLayerImgInfo = function () {
            return {
                stretch: this.layer.stretch,
                startTime: this.layer.startTime,
                inPoint: this.layer.inPoint,
                outPoint: this.layer.outPoint
            };
        };
        LayerObj.prototype.isNullLayer = function () {
            return this.layer.nullLayer;
        };
        LayerObj.prototype.getNodeName = function () {
            return this.nodeName;
        };
        LayerObj.prototype.savePicture = function (path) { };
        LayerObj.prototype.getSpriteInfo = function (frameDuration) {
            var name = this.getNodeName();
            var startTime = 0;
            var spriteDuration = frameDuration;
            var duration = this.duration;
            var eachSpriteNum;
            var allSpriteNum = 0;
            var markerSpriteInfo = AEUtils.getMarkerSpriteInfo(this.layer);
            if (markerSpriteInfo) {
                startTime = markerSpriteInfo.time;
                this.loopSprite = markerSpriteInfo.loop;
                eachSpriteNum = markerSpriteInfo.imageNum;
                spriteDuration = frameDuration;
                allSpriteNum = Utils.addAllValue(eachSpriteNum);
                duration = allSpriteNum * spriteDuration;
            }
            else {
                eachSpriteNum = [];
            }
            return { startTime: startTime, spriteDuration: spriteDuration, duration: duration, allSpriteNum: allSpriteNum, eachSpriteNum: eachSpriteNum, name: name };
        };
        return LayerObj;
    }());
    AEObject.LayerObj = LayerObj;
})(AEObject || (AEObject = {}));
var Utils;
(function (Utils) {
    var Unit = Types.Unit;
    Utils.IMG_DIR = 'imgs';
    function createFolder(path) {
        var folder = new Folder(path);
        if (folder.exists) {
            if (!removeFolder(folder)) {
                throw new Error(Utils.err(510, '该文件夹可能被占用，因此无法删除：' + folder.fullName));
            }
        }
        if (folder.create()) {
            return folder;
        }
        else {
            throw new Error(Utils.err(511, '创建文件夹失败，请更换路径'));
        }
    }
    Utils.createFolder = createFolder;
    function removeFolder(folder) {
        var files = folder.getFiles();
        var fileLength = files.length;
        for (var i = 0; i < fileLength; i++) {
            var file = files[i];
            if (file instanceof Folder) {
                if (!removeFolder(file)) {
                    return false;
                }
            }
            else {
                if (!file.remove()) {
                    return false;
                }
            }
        }
        return folder.remove();
    }
    Utils.removeFolder = removeFolder;
    function hasNonAscii(s) {
        if (!s) return false;
        for (var i = 0; i < s.length; i++) { if (s.charCodeAt(i) > 127) return true; }
        return false;
    }
    Utils.hasNonAscii = hasNonAscii;
    function copyFolder(srcFolder, dstFolder) {
        if (!dstFolder.exists) { dstFolder.create(); }
        var files = srcFolder.getFiles();
        for (var i = 0; i < files.length; i++) {
            var f = files[i];
            if (f instanceof Folder) {
                var subDst = new Folder(dstFolder.fsName + '/' + f.name);
                copyFolder(f, subDst);
            } else {
                var to = new File(dstFolder.fsName + '/' + f.name);
                f.copy(to.fsName);
            }
        }
        return true;
    }
    Utils.copyFolder = copyFolder;
    function round(number, precision) {
        if (precision === void 0) { precision = 0; }
        if (Math.abs(number) < 0.00001) {
            return 0;
        }
        else {
            return Math.round(Number(number + 'e' + precision)) / Math.pow(10, precision);
        }
    }
    Utils.round = round;
    function getValueWithUnit(value, precision, unit) {
        if (unit == Unit.REM) {
            return round(value / 100, precision + 2) + 'rem';
        }
        else if (unit == Unit.RPX) {
            return round(value, precision) + 'rpx';
        }
        else {
            return round(value, precision) + 'px';
        }
    }
    Utils.getValueWithUnit = getValueWithUnit;
    function getUnitString(unit) {
        switch (unit) {
            case Types.Unit.REM:
                return 'rem';
            case Types.Unit.RPX:
                return 'rpx';
            default:
                return 'px';
        }
    }
    Utils.getUnitString = getUnitString;
    function saveStringToFile(path, content) {
        var file = new File(path);
        file.open('w');
        file.encoding = 'UTF-8';
        file.write(content);
        file.close();
    }
    Utils.saveStringToFile = saveStringToFile;
    function err(code, message) {
        return "(\u9519\u8BEF\u4EE3\u7801".concat(code, ")").concat(message);
    }
    Utils.err = err;
    function wrapErr(code, message) {
        var msg = String(message);
        if (msg.indexOf('(\u9519\u8BEF\u4EE3\u7801') === 0) {
            return msg;
        }
        return err(code, msg);
    }
    Utils.wrapErr = wrapErr;
    function isArraySame(array1, array2) {
        for (var i = 0; i < array1.length; i++) {
            if (array1[i] != array2[i]) {
                return false;
            }
        }
        return true;
    }
    Utils.isArraySame = isArraySame;
    function convertNameToNormal(name) {
        var newName = convertPYs(name).replace(/\W/g, '_');
        if (newName.length > 50) {
            newName = newName.substr(0, 50);
        }
        return newName;
    }
    Utils.convertNameToNormal = convertNameToNormal;
    function isLinearEase(bezier) {
        return bezier[0] == 0 && bezier[1] == 0 && bezier[2] == 1 && bezier[3] == 1;
    }
    Utils.isLinearEase = isLinearEase;
    function isInArray(value, array) {
        for (var i = 0; i < array.length; i++) {
            if (value === array[i]) {
                return true;
            }
        }
        return false;
    }
    Utils.isInArray = isInArray;
    function prefixZeroToInteger(num, length) {
        return ('0000000000000000' + num).substr(-length);
    }
    Utils.prefixZeroToInteger = prefixZeroToInteger;
    function getKeyOfExportedImageLayerObj(source, markerSpriteInfo) {
        var key;
        if (source.duration > 0 && markerSpriteInfo) {
            key = "".concat(source.id, "-").concat(markerSpriteInfo.time, "-").concat(markerSpriteInfo.imageNum.join('='), "-").concat(markerSpriteInfo.loop ? 1 : 0);
        }
        else {
            key = "".concat(source.id);
        }
        return key;
    }
    Utils.getKeyOfExportedImageLayerObj = getKeyOfExportedImageLayerObj;
    function getUnExistFilePath(path, name) {
        for (var j = 0; j < 1000; j++) {
            var file = new File("".concat(path, "/").concat(name, "_").concat(j, ".png"));
            if (!file.exists) {
                return file.fsName;
            }
        }
        return "".concat(path, "/").concat(name, ".png");
    }
    Utils.getUnExistFilePath = getUnExistFilePath;
    function formatDateTime(d) {
        function pad(n) { return n < 10 ? '0' + n : '' + n; }
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }
    Utils.formatDateTime = formatDateTime;
    function getItemHierarchyPath(item) {
        var parts = [];
        var cur = item;
        while (cur) {
            parts.push(cur.name);
            var pf = cur.parentFolder;
            if (!pf || pf === app.project.rootFolder) { break; }
            cur = pf;
        }
        parts.reverse();
        return parts.join('/');
    }
    Utils.getItemHierarchyPath = getItemHierarchyPath;
    function addAllValue(values) {
        var allValue = 0;
        for (var _i = 0, values_1 = values; _i < values_1.length; _i++) {
            var value = values_1[_i];
            allValue += value;
        }
        return allValue;
    }
    Utils.addAllValue = addAllValue;
})(Utils || (Utils = {}));
var __extends = (this && this.__extends) || (function () {
    var extendStatics = function (d, b) {
        extendStatics = Object.setPrototypeOf ||
            ({ __proto__: [] } instanceof Array && function (d, b) { d.__proto__ = b; }) ||
            function (d, b) { for (var p in b) if (Object.prototype.hasOwnProperty.call(b, p)) d[p] = b[p]; };
        return extendStatics(d, b);
    };
    return function (d, b) {
        if (typeof b !== "function" && b !== null)
            throw new TypeError("Class extends value " + String(b) + " is not a constructor or null");
        extendStatics(d, b);
        function __() { this.constructor = d; }
        d.prototype = b === null ? Object.create(b) : (__.prototype = b.prototype, new __());
    };
})();
var AEObject;
(function (AEObject) {
    var PropertyName = Types.PropertyName;
    var SaveImageType = Types.SaveImageType;
    var round = Utils.round;
    var WebLayerObj = (function (_super) {
        __extends(WebLayerObj, _super);
        function WebLayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration, unit) {
            var _this = _super.call(this, selectedLayer, workAreaStart, workAreaEnd, frameDuration) || this;
            _this.unit = unit;
            _this.imageWidth = 0;
            _this.imageHeight = 0;
            _this.left = 0;
            _this.top = 0;
            _this.threeDLayer = selectedLayer.threeDLayer;
            _this.correctStartAndEndTime();
            // 高斯模糊（Bug17）：读图层 Gaussian Blur 效果的 Blurriness（值 + 关键帧），导出为 CSS filter: blur(Npx)。
            // 关键帧时间=合成时间；静态值=图层 startTime 处的值（动画首帧衔接）。
            _this.blurInfo = getGaussianBlurInfo(selectedLayer, _this.startTime);
            return _this;
        }
        // 读取图层效果里的标准高斯模糊（ADBE Gaussian Blur）的模糊量。
        // 效果 matchName 用前缀匹配：同名效果多实例/重命名时 AE 会给 matchName 加序号（如 "ADBE Gaussian Blur 2"，属性变 "ADBE Gaussian Blur 2-0001"）。
        // 模糊量属性：标准 matchName "ADBE Blurriness" 优先，兜底取效果内第一个可读 number 属性（新版高斯模糊的"模糊度"）。
        // 返回 { value, keyframes:[{time,value}], isAnim }；无效果/效果禁用/读取失败返回 null。
        function getGaussianBlurInfo(layer, startTime) {
            try {
                var effectCount = layer.effect.numProperties;
                for (var e = 1; e <= effectCount; e++) {
                    var effectItem = layer.effect(e);
                    if (effectItem.matchName != null && effectItem.matchName.indexOf("ADBE Gaussian Blur") == 0 && effectItem.enabled) {
                        var blurriness = null;
                        try { blurriness = effectItem.property("ADBE Blurriness"); } catch (e3) { blurriness = null; }
                        if (blurriness == null) {
                            var propCount = effectItem.numProperties;
                            for (var p = 1; p <= propCount; p++) {
                                var candidate = effectItem.property(p);
                                if (candidate != null && typeof candidate.value == "number") {
                                    blurriness = candidate;
                                    break;
                                }
                            }
                        }
                        if (blurriness == null) { return null; }
                        var value = blurriness.value;
                        var keyframes = [];
                        var numKeys = blurriness.numKeys;
                        if (numKeys > 0) {
                            var valueAtStart = blurriness.valueAtTime(startTime, false);
                            for (var k = 1; k <= numKeys; k++) {
                                keyframes.push({ time: blurriness.keyTime(k), value: blurriness.valueAtTime(blurriness.keyTime(k), false) });
                            }
                            return { value: valueAtStart, keyframes: keyframes, isAnim: numKeys > 1 };
                        }
                        return { value: value, keyframes: [], isAnim: false };
                    }
                }
            }
            catch (e2) { }
            return null;
        }
        WebLayerObj.prototype.correctStartAndEndTime = function () {
            var keyPropertyFrameValues = this.frameData.getKeyPropertyFrameValues(this.startTime, this.endTime);
            var opacityPropertyFrameValues = keyPropertyFrameValues[PropertyName.Opacity];
            if (!opacityPropertyFrameValues)
                return;
            var visibleStartTime = this.startTime;
            if (opacityPropertyFrameValues[0].value[0] == 0 && this.frameData.getOpacityAtTime(this.startTime) == 0) {
                var opacityStartTime = opacityPropertyFrameValues[0].time;
                var lastTime = opacityStartTime;
                for (var i = 0; i < opacityPropertyFrameValues.length; i++) {
                    var frameValue = opacityPropertyFrameValues[i];
                    if (frameValue.value[0] == 0 && Utils.isLinearEase(frameValue.bezier)) {
                        opacityStartTime = lastTime;
                        lastTime = frameValue.time;
                    }
                    else {
                        break;
                    }
                }
                visibleStartTime = Math.max(visibleStartTime, opacityStartTime);
            }
            var visibleEndTime = this.endTime;
            if (opacityPropertyFrameValues[opacityPropertyFrameValues.length - 1].value[0] == 0 &&
                this.frameData.getOpacityAtTime(this.endTime) == 0) {
                var opacityEndTime = opacityPropertyFrameValues[opacityPropertyFrameValues.length - 1].time;
                var lastTime = opacityEndTime;
                for (var i = opacityPropertyFrameValues.length - 1; i >= 0; i--) {
                    var frameValue = opacityPropertyFrameValues[i];
                    if (frameValue.value[0] == 0 && Utils.isLinearEase(frameValue.bezier)) {
                        opacityEndTime = lastTime;
                        lastTime = frameValue.time;
                    }
                    else {
                        break;
                    }
                }
                visibleEndTime = Math.min(visibleEndTime, opacityEndTime);
            }
            if (visibleStartTime == this.startTime && visibleEndTime == this.endTime)
                return;
            keyPropertyFrameValues = this.frameData.getKeyPropertyFrameValues(visibleStartTime, visibleEndTime);
            var tempStartTime = round(visibleStartTime, 6);
            var tempEndTime = round(visibleEndTime, 6);
            for (var key in keyPropertyFrameValues) {
                var frameValue = keyPropertyFrameValues[key];
                if (!Utils.isLinearEase(frameValue[0].bezier) && round(frameValue[0].time, 6) < tempStartTime) {
                    tempStartTime = frameValue[0].time;
                }
                if (!Utils.isLinearEase(frameValue[frameValue.length - 2].bezier) &&
                    round(frameValue[frameValue.length - 1].time, 6) > tempEndTime) {
                    tempEndTime = frameValue[frameValue.length - 1].time;
                }
            }
            this.startTime = Math.max(tempStartTime, this.startTime);
            this.endTime = Math.min(tempEndTime, this.endTime);
            this.duration = this.endTime - this.startTime;
        };
        WebLayerObj.prototype.initBackgroundValue = function (backgroundColor, frameDuration, frameRate, atlasShape) {
            var srcObj = this.layer.source;
            // Bug19：文字/形状/空对象图层 source 为 null（AE 行为），直接访问 srcObj.duration 抛 "TypeError: null 不是对象"（getValidLayers 已分类报错，这里是双保险）。
            if (srcObj != null && srcObj.duration > 0) {
                var layerImgInfo = this.getLayerImgInfo();
                var spriteInfo = this.getSpriteInfo(frameDuration);
                if (spriteInfo.eachSpriteNum.length == 0) {
                    this.backgroundSource = undefined;
                }
                else if (spriteInfo.eachSpriteNum.length == 1 && spriteInfo.eachSpriteNum[0] == 1) {
                    this.backgroundSource = AEUtils.generateSingleFrameData(spriteInfo.name, spriteInfo.startTime, frameRate, layerImgInfo);
                }
                else {
                    this.backgroundSource = AEUtils.generateBigSpriteData(srcObj, spriteInfo, layerImgInfo, atlasShape);
                }
            }
            else if (srcObj != null && srcObj.duration == 0 && srcObj instanceof FootageItem) {
                this.backgroundSource = AEUtils.generateSingleImageData(srcObj, this.getNodeName());
                if (this.backgroundSource == undefined && !this.isNullLayer()) {
                    this.backgroundColor = backgroundColor;
                }
            }
            else {
                if (!this.isNullLayer()) {
                    this.backgroundColor = backgroundColor;
                }
                this.backgroundSource = undefined;
            }
        };
        WebLayerObj.prototype.isSpriteAnim = function () {
            return !!(this.backgroundSource && !('saveImageType' in this.backgroundSource));
        };
        WebLayerObj.prototype.savePicture = function (path, writePath) {
            if (!this.backgroundSource)
                return;
            var targetFilePath = path + '/' + this.backgroundSource.spriteName;
            var targetFile = new File(targetFilePath);
            if (targetFile.exists)
                return;
            var outDir = writePath || path;
            var filePath = outDir + '/' + this.backgroundSource.spriteName;
            // Bug22：中文路径走 staging（writePath）时，targetFile.exists 检查的是最终目录（尚未复制、不存在），
            // 同名文件（含 Windows 大小写不敏感）写在 staging 会触发 AE"文件已存在，是否覆盖"弹窗——写入前同样检查。
            var stagingFile = new File(filePath);
            if (stagingFile.exists)
                return;
            if ('saveImageType' in this.backgroundSource) {
                switch (this.backgroundSource.saveImageType) {
                    case SaveImageType.SAVE_FROM_PSD:
                        AEUtils.savePsdAsPng(this.layer.source, filePath);
                        break;
                    case SaveImageType.SAVE_FROM_COMP:
                        AEUtils.saveFrameAsPng(this.layer.source, filePath, this.backgroundSource);
                        break;
                    case Types.SaveImageType.COPY:
                        AEUtils.copySingleImage(this.layer.source, filePath);
                        break;
                }
            }
            else {
                AEUtils.saveBigSprite(this.layer.source, filePath, this.backgroundSource);
            }
        };
        return WebLayerObj;
    }(AEObject.LayerObj));
    AEObject.WebLayerObj = WebLayerObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var PropertyName = Types.PropertyName;
    var round = Utils.round;
    var WebCssLayerObj = (function (_super) {
        __extends(WebCssLayerObj, _super);
        function WebCssLayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration, isEnterAnim, isLoopAnim, isTrackMatte, unit) {
            var _this = _super.call(this, selectedLayer, workAreaStart, workAreaEnd, frameDuration, unit) || this;
            _this.isInSvgDiv = false;
            _this.isLoopAnim = isLoopAnim;
            _this.isTrackMatte = isTrackMatte;
            _this.trackMatteLayerObj = null;
            _this.sizeMultiple = 1;
            var realTime = isEnterAnim ? _this.endTime : _this.startTime;
            var frameAllValue = _this.frameData.getAllValueAtTime(realTime);
            var rect = selectedLayer.sourceRectAtTime(realTime, false);
            var originX = frameAllValue.anchor[0] / rect.width;
            var originY = frameAllValue.anchor[1] / rect.height;
            var originZ;
            if (_this.threeDLayer && frameAllValue.anchor.length == 3) {
                originZ = frameAllValue.anchor[2];
            }
            else {
                originZ = 0;
            }
            _this.origin = [originX, originY, originZ];
            _this.imageWidth = Math.round(rect.width);
            _this.imageHeight = Math.round(rect.height);
            _this.realScale = frameAllValue.scale;
            // 3D 图层的 left/top 保留小数像素：position/anchor 多为浮点，取整到整数会丢 0.2–0.5px，
            // 在 perspective 下被放大成可见的细微位移。2D 仍取整（保持逐字节不变、像素对齐）。
            var _posPrec = _this.threeDLayer ? 3 : 0;
            _this.left = Utils.round(frameAllValue.position[0] - _this.imageWidth * _this.origin[0], _posPrec);
            _this.top = Utils.round(frameAllValue.position[1] - _this.imageHeight * _this.origin[1], _posPrec);
            _this.realPosition = frameAllValue.position;
            _this.realRotate = frameAllValue.rotation;
            if (selectedLayer.nullLayer) {
                _this.realOpacity = 1;
            }
            else {
                _this.realOpacity = frameAllValue.opacity;
            }
            frameAllValue = _this.frameData.getAllValueAtTime(_this.startTime);
            _this.startScale = frameAllValue.scale;
            _this.startPosition = frameAllValue.position;
            _this.startRotate = frameAllValue.rotation;
            if (selectedLayer.nullLayer) {
                _this.startOpacity = 1;
            }
            else {
                _this.startOpacity = frameAllValue.opacity;
            }
            return _this;
        }
        WebCssLayerObj.prototype.getTransformPropertyGroups = function () {
            if (!this.transformBezierFrameInfos) return null;
            
            var groups = [];
            var propertySignatures = {};
            
            // 1. 生成每个属性的签名
            for (var propertyName in this.transformBezierFrameInfos) {
                if (propertyName == PropertyName.Opacity) continue;
                
                var frames = this.transformBezierFrameInfos[propertyName];
                var signature = "";
                for (var i = 0; i < frames.length; i++) {
                    signature += frames[i].time + "_";
                    if (frames[i].bezier) {
                        signature += frames[i].bezier.join(",") + "_";
                    } else {
                        signature += "L_";
                    }
                }
                propertySignatures[propertyName] = signature;
            }
            
            // 2. 根据签名分组
            var signatureGroups = {};
            for (var propertyName in propertySignatures) {
                var sig = propertySignatures[propertyName];
                if (!signatureGroups[sig]) {
                    signatureGroups[sig] = [];
                }
                signatureGroups[sig].push(propertyName);
            }
            
            // 3. 转换为数组格式
            for (var sig in signatureGroups) {
                groups.push(signatureGroups[sig]);
            }
            
            return groups;
        };

        WebCssLayerObj.prototype.ensureStaticZInTransformGroups = function (transformGroups) {
            // 三维图层存在静态 Z 深度（position.z−anchor.z）且只有贝塞尔 transform 动画时，关键帧的 transform 简写会覆盖基础样式中的 translateZ，
            // 需要把 Position 补进第一个动画组（Z 分量按绝对深度输出），保证动画全程 Z 位置不丢失。
            // 注意：getPropertyAnimCommand 与 getCSSPropertyAnimCode 必须走同一份补全逻辑，否则 animation 名字与 @keyframes 名字对不上。
            if (transformGroups && this.threeDLayer && this.realPosition && this.realPosition.length > 2 &&
                (this.realPosition[2] - this.origin[2]) != 0 &&
                !(this.allNormalFrameInfos && this.allNormalFrameInfos[PropertyName.Position])) {
                var positionInGroups = false;
                for (var pg = 0; pg < transformGroups.length; pg++) {
                    if (Utils.isInArray(PropertyName.Position, transformGroups[pg])) {
                        positionInGroups = true;
                        break;
                    }
                }
                if (!positionInGroups && transformGroups.length > 0) {
                    transformGroups[0].push(PropertyName.Position);
                }
            }
            return transformGroups;
        };

        // 基础样式与关键帧必须用同一种表征（独立属性 translate/rotate/scale 或 transform 简写），
        // 否则同一个旋转/缩放会被“基础独立属性 + 关键帧简写”叠加两次（CSS 规范里二者是不同属性，合成而非覆盖），
        // 表现为三维旋转方向看起来反了、或角度翻倍。判定取“两边原本各自条件的并集”，保证任一边想用独立属性时两边都用。
        WebCssLayerObj.prototype.usesIndependentTransformProps = function () {
            var tfbi = this.transformBezierFrameInfos;
            var baseIndep = !!(tfbi && (tfbi[PropertyName.Scale] ||
                tfbi[PropertyName.ZRotation] || tfbi[PropertyName.XRotation] || tfbi[PropertyName.YRotation]));
            var kfIndep = false;
            var groups = this.getTransformPropertyGroups();
            if (groups && groups.length > 1) kfIndep = true;
            if (this.allNormalFrameInfos) {
                for (var k in this.allNormalFrameInfos) {
                    if (k != PropertyName.Opacity) { kfIndep = true; break; }
                }
            }
            return baseIndep || kfIndep;
        };

        WebCssLayerObj.prototype.getPropertyAnimCommand = function () {
            this.initKeyPropertiesData();
            var propertyAnim = '';
            if (this.allNormalFrameInfos ||
                (this.opacityBezierFrameInfos == undefined && this.needToAddFirstAndLastCSSAnimFrame())) {
                if (this.isLoopAnim) {
                    propertyAnim = "".concat(this.getNodeName(), "_anim ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
                }
                else {
                    propertyAnim = "".concat(this.getNodeName(), "_anim ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s linear both");
                }
            }
            
            var transformGroups = this.ensureStaticZInTransformGroups(this.getTransformPropertyGroups());
            if (transformGroups) {
                var useIndependentProperties = transformGroups.length > 1;
                
                for (var i = 0; i < transformGroups.length; i++) {
                    var group = transformGroups[i];
                    if (propertyAnim.length > 0) {
                        propertyAnim += ', ';
                    }
                    
                    var animName = "";
                    if (!useIndependentProperties) {
                        // 只有一个组（所有属性一致），使用旧命名
                        animName = "".concat(this.getNodeName(), "_transform_bezier_anim");
                    } else {
                        // 多个组，使用新命名
                        var suffix = "";
                        // 如果组内只有一个属性，直接用属性名
                        if (group.length == 1) {
                            suffix = this.getPropertySuffix(group[0]);
                        } else {
                            // 组内有多个属性，组合命名，例如 _pos_scale
                            for (var j = 0; j < group.length; j++) {
                                var s = this.getPropertySuffix(group[j]);
                                // 去掉下划线前缀再拼接，或者简化
                                // 这里简化处理：直接拼接，或者取第一个代表
                                // 为了清晰，我们把所有属性后缀拼起来
                                suffix += s; 
                            }
                        }
                        animName = this.getNodeName() + "_transform_bezier_anim" + suffix;
                    }

                    if (this.isLoopAnim) {
                        propertyAnim += "".concat(animName, " ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
                    }
                    else {
                        propertyAnim += "".concat(animName, " ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s both");
                    }
                }
            }
            
            if (this.opacityBezierFrameInfos) {
                if (propertyAnim.length > 0) {
                    propertyAnim += ', ';
                }
                if (this.isLoopAnim) {
                    propertyAnim += "".concat(this.getNodeName(), "_opacity_bezier_anim ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
                }
                else {
                    propertyAnim += "".concat(this.getNodeName(), "_opacity_bezier_anim ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s both");
                }
            }
            // 高斯模糊动画（Bug17）：animation 属性追加 filter 动画（与 keyframes 输出同名，见 getCSSPropertyAnimCode）。
            if (this.blurInfo && this.blurInfo.isAnim) {
                if (propertyAnim.length > 0) {
                    propertyAnim += ', ';
                }
                if (this.isLoopAnim) {
                    propertyAnim += "".concat(this.getNodeName(), "_filter_anim ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
                }
                else {
                    propertyAnim += "".concat(this.getNodeName(), "_filter_anim ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s both");
                }
            }
            return propertyAnim;
        };
        // ========== 遮罩独立动画（实验开关，方案3；详见 参考/遮罩独立动画设计.md）==========
        // 下列方法都挂在"遮罩层"自己的 layerObj 上：把 AE 遮罩层的位移/缩放/透明度/序列帧，翻译成
        // "被遮罩层外层静态包裹 div"的 mask-position / mask-size / opacity。
        // 为什么必须是静态包裹层：CSS mask 作用于元素自身局部坐标系，元素自己的 transform 会连带 mask 一起变换
        //（已浏览器实测），把 mask 挂在无 transform 的包裹层上，遮罩动画与内容动画才真正互不影响。
        // 换算（AE 像素口径，输出时 × sizeMultiple）：源左上角 = position − anchor×scale
        //   mask-size     = W*sx , H*sy（序列帧再 × 图集列数/行数）
        //   mask-position = pos.x − ox*W*sx , pos.y − oy*H*sy（序列帧再减去当前帧在图集中的偏移）
        WebCssLayerObj.prototype.getMatteFramesOfProperty = function (propertyName) {
            if (this.allNormalFrameInfos && this.allNormalFrameInfos[propertyName]) {
                return this.allNormalFrameInfos[propertyName];
            }
            if (this.transformBezierFrameInfos && this.transformBezierFrameInfos[propertyName]) {
                return this.transformBezierFrameInfos[propertyName];
            }
            if (propertyName == PropertyName.Opacity && this.opacityBezierFrameInfos) {
                return this.opacityBezierFrameInfos;
            }
            return null;
        };
        WebCssLayerObj.prototype.buildMaskRect = function (position, scale) {
            var sx = scale[0];
            var sy = scale[1];
            return {
                x: position[0] - this.imageWidth * this.origin[0] * sx,
                y: position[1] - this.imageHeight * this.origin[1] * sy,
                scaleX: sx,
                scaleY: sy
            };
        };
        WebCssLayerObj.prototype.getMaskRectAtTime = function (currentTime) {
            return this.buildMaskRect(this.frameData.getValueAtTimeAfterCorrect(PropertyName.Position, currentTime), this.frameData.getValueAtTimeAfterCorrect(PropertyName.Scale, currentTime));
        };
        // 输出一组 mask-position / mask-size 声明（-webkit- 与免前缀双写）。
        // frameColumn/frameRow 是序列帧在图集中的格子坐标；非序列帧传 0。
        WebCssLayerObj.prototype.getMaskRectDeclarations = function (rect, frameColumn, frameRow, indent) {
            var bgSrc = this.backgroundSource;
            var isSprite = this.isSpriteAnim();
            var atlasColumn = isSprite ? bgSrc.column : 1;
            var atlasRaw = isSprite ? bgSrc.raw : 1;
            var frameWidth = Math.abs(this.imageWidth) * rect.scaleX;
            var frameHeight = Math.abs(this.imageHeight) * rect.scaleY;
            var multiple = this.sizeMultiple;
            var posX = (rect.x - frameColumn * frameWidth) * multiple;
            var posY = (rect.y - frameRow * frameHeight) * multiple;
            var sizeW = frameWidth * atlasColumn * multiple;
            var sizeH = frameHeight * atlasRaw * multiple;
            var posValue = "".concat(Utils.getValueWithUnit(posX, 3, this.unit), " ").concat(Utils.getValueWithUnit(posY, 3, this.unit));
            var sizeValue = "".concat(Utils.getValueWithUnit(sizeW, 3, this.unit), " ").concat(Utils.getValueWithUnit(sizeH, 3, this.unit));
            return "".concat(indent, "-webkit-mask-position: ").concat(posValue, ";\n").concat(indent, "mask-position: ").concat(posValue, ";\n").concat(indent, "-webkit-mask-size: ").concat(sizeValue, ";\n").concat(indent, "mask-size: ").concat(sizeValue, ";\n");
        };
        // 位移与缩放都写 mask-position（缩放要按锚点补偿位移），因此两者必须落在同一条属性轨上。
        // 关键帧时间与缓动完全一致时可以逐关键帧输出（保留贝塞尔）；否则退化为逐帧采样 + 线性（精确到一帧，不丢动画）。
        WebCssLayerObj.prototype.isMatteFramesAligned = function (framesA, framesB) {
            if (!framesA || !framesB) {
                return true;
            }
            if (framesA.length != framesB.length) {
                return false;
            }
            for (var i = 0; i < framesA.length; i++) {
                if (Math.abs(framesA[i].time - framesB[i].time) > 0.000001) {
                    return false;
                }
                var bezierA = framesA[i].bezier;
                var bezierB = framesB[i].bezier;
                var linearA = Utils.isLinearEase(bezierA);
                var linearB = Utils.isLinearEase(bezierB);
                if (linearA != linearB) {
                    return false;
                }
                if (!linearA) {
                    if (!bezierA || !bezierB || bezierA.length != bezierB.length) {
                        return false;
                    }
                    for (var j = 0; j < bezierA.length; j++) {
                        if (Utils.round(bezierA[j], 4) != Utils.round(bezierB[j], 4)) {
                            return false;
                        }
                    }
                }
            }
            return true;
        };
        WebCssLayerObj.prototype.getMatteMaskTimeList = function (framesList) {
            var timeList = [];
            for (var fi = 0; fi < framesList.length; fi++) {
                var frames = framesList[fi];
                if (!frames) {
                    continue;
                }
                for (var i = 0; i < frames.length; i++) {
                    timeList.push(frames[i].time);
                }
            }
            timeList = timeList.sort(function (a, b) { return a - b; });
            var newTimeList = [];
            for (var k = 0; k < timeList.length; k++) {
                if (newTimeList.length == 0 || Math.abs(newTimeList[newTimeList.length - 1] - timeList[k]) > 0.000001) {
                    newTimeList.push(timeList[k]);
                }
            }
            if (newTimeList.length > 0) {
                if (Math.abs(newTimeList[0] - this.startTime) < 0.01) {
                    newTimeList[0] = this.startTime;
                }
                else if (newTimeList[0] > this.startTime) {
                    newTimeList.splice(0, 0, this.startTime);
                }
                var lastIndex = newTimeList.length - 1;
                if (Math.abs(newTimeList[lastIndex] - this.endTime) < 0.01) {
                    newTimeList[lastIndex] = this.endTime;
                }
                else if (newTimeList[lastIndex] < this.endTime) {
                    newTimeList.push(this.endTime);
                }
            }
            return newTimeList;
        };
        WebCssLayerObj.prototype.getMatteAnimTiming = function (animName) {
            // 必须显式写 linear：CSS 的 animation-timing-function 默认是 ease，
            // 而本轨只在非线性关键帧上输出 per-keyframe cubic-bezier，线性段若不声明就会被 ease 掉
            //（实测 2s 动画在 t=1 处进度变成 0.802，mask-position 整体偏移）。
            // per-keyframe 的 cubic-bezier 会覆盖这里的 linear，二者不冲突；与既有 :1435 的写法口径一致。
            if (this.isLoopAnim) {
                return "".concat(animName, " ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
            }
            return "".concat(animName, " ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s linear both");
        };
        // 包裹层的完整 CSS（规则 + 各条 @keyframes）。wrapperClass 由被遮罩层节点名派生。
        // ===== 遮罩独立动画 · SVG 模式（实验，方案1）=====
        // 遮罩层输出成 <mask> 内的 <g><image>，被遮罩内容用 <foreignObject> 原样包住原来的 div。
        // 相对方案3（mask-position/mask-size）的好处：
        //   1) 遮罩动画表示与普通图层完全同构（transform-origin + 独立 translate/scale/rotate），
        //      位移与缩放是两个独立 CSS 属性 → 各带自己的缓动、关键帧数与普通图层一致，不再有耦合逐帧问题；
        //   2) 支持遮罩旋转与镜像（mask-size 表达不了的那两项）；
        //   3) 内容侧是真 div → 雪碧图 background-position、预合成子树、mix-blend-mode、内部 z-index 全部保留。
        // transform-box: fill-box 让 transform-origin 的百分比相对 <g> 的 bbox 解析，与 div 版语义一致（已浏览器实测）。
        // 单位：<svg> 宽高用当前单位（rem/rpx 由 viewBox 自动换算），viewBox 与内部几何统一为"已乘 sizeMultiple 的像素"，
        // 因此遮罩 layerObj 的 unit 在 SVG 模式下被置为 PX（见 checkLayersAndInitDataRecurve）——SVG 用户坐标不认 rem。
        WebCssLayerObj.prototype.getMatteSvgCssCode = function (svgClass, groupClass, containerWidth, containerHeight, zIndexValue, svgUnit) {
            var bgSrc = this.backgroundSource;
            if (!bgSrc) {
                return '';
            }
            // 与方案3同理：关键帧数据懒加载，而遮罩层的 getCssItemCode 在本模式下被跳过，必须显式初始化。
            this.initKeyPropertiesData();
            var propertyAnim = this.getPropertyAnimCommand();
            var useIndependentProperties = this.usesIndependentTransformProps();
            var multiple = this.sizeMultiple;
            var cssCode = "\n/* 遮罩组（遮罩独立动画·SVG）：遮罩层=".concat(this.layer.name, " */\n.").concat(svgClass, "\n{\n    position: absolute;\n    left: 0;\n    top: 0;\n    width: ").concat(Utils.getValueWithUnit(containerWidth * multiple, 0, svgUnit), ";\n    height: ").concat(Utils.getValueWithUnit(containerHeight * multiple, 0, svgUnit), ";\n");
            // svg 容器覆盖整个容器：本身不拦截点击，交互由 foreignObject 内的 HTML 内容承接。
            cssCode += "\tpointer-events: none;\n";
            cssCode += "}\n\n".concat(".", svgClass, " foreignObject\n{\n\tpointer-events: auto;\n}\n\n");
            if (zIndexValue !== undefined) {
                cssCode += "\tz-index: ".concat(zIndexValue, ";\n");
            }
            cssCode += "}\n\n";
            cssCode += ".".concat(groupClass, "\n{\n\ttransform-box: fill-box;\n");
            cssCode += "\ttransform-origin: ".concat(Utils.round(this.origin[0] * 100, 4), "% ").concat(Utils.round(this.origin[1] * 100, 4), "%;\n");
            if (useIndependentProperties) {
                var scaleIsAnimated = (this.transformBezierFrameInfos && this.transformBezierFrameInfos[PropertyName.Scale]) ||
                    (this.allNormalFrameInfos && this.allNormalFrameInfos[PropertyName.Scale]);
                if (!scaleIsAnimated && (this.startScale[0] != 1 || this.startScale[1] != 1)) {
                    cssCode += "\tscale: ".concat(Utils.round(this.startScale[0], 4), " ").concat(Utils.round(this.startScale[1], 4), ";\n");
                }
                if (this.startRotate[0] != 0) {
                    cssCode += "\trotate: ".concat(this.startRotate[0], "deg;\n");
                }
            }
            else {
                if (this.startRotate[0] != 0 || this.startScale[0] != 1 || this.startScale[1] != 1) {
                    cssCode += '\ttransform:';
                    if (this.startRotate[0] != 0) {
                        cssCode += " rotate(".concat(this.startRotate[0], "deg)");
                    }
                    if (this.startScale[0] != 1 || this.startScale[1] != 1) {
                        cssCode += " scale(".concat(Utils.round(this.startScale[0], 4), ", ").concat(Utils.round(this.startScale[1], 4), ")");
                    }
                    cssCode += ';\n';
                }
            }
            if (this.startOpacity != 1) {
                cssCode += "\topacity: ".concat(this.startOpacity, ";\n");
            }
            if (propertyAnim.length > 0) {
                cssCode += "\tanimation: ".concat(propertyAnim, ";\n");
            }
            cssCode += "}\n\n";
            // 关键帧原样复用普通图层通道（translate/scale/rotate/opacity + per-keyframe cubic-bezier）
            cssCode += this.getCSSPropertyAnimCode();
            return cssCode;
        };
        WebCssLayerObj.prototype.getMatteWrapperCssCode = function (wrapperClass, containerWidth, containerHeight, zIndexValue) {
            var bgSrc = this.backgroundSource;
            if (!bgSrc) {
                return '';
            }
            // 关键帧数据是懒加载的：全引擎只有 getPropertyAnimCommand（:1427）会调 initKeyPropertiesData，
            // 而本模式下遮罩层的 getCssItemCode（唯一的调用链入口）被整条跳过 → allNormalFrameInfos /
            // transformBezierFrameInfos 全是 undefined → 位移/缩放/透明度关键帧一条都读不到，只剩静态末态值
            //（表现为"遮罩缩放/位移动画没导出"，但静态尺寸位置又是对的）。所以这里必须显式初始化一次。
            // 幂等：getKeyPropertyFrameValues 每次返回新副本，correctKeyPropertyFrameValues 的裁剪重复执行无副作用。
            this.initKeyPropertiesData();
            var isSprite = this.isSpriteAnim();
            var positionFrames = this.getMatteFramesOfProperty(PropertyName.Position);
            var scaleFrames = this.getMatteFramesOfProperty(PropertyName.Scale);
            var opacityFrames = this.getMatteFramesOfProperty(PropertyName.Opacity);
            var staticRect = this.buildMaskRect(this.realPosition, this.realScale);
            var keyframesCode = '';
            var animList = [];
            // —— mask 轨：位移/缩放（非序列帧）——
            if (!isSprite && (positionFrames || scaleFrames)) {
                var maskAnimName = "".concat(wrapperClass, "_anim");
                var aligned = this.isMatteFramesAligned(positionFrames, scaleFrames);
                var easingFrames = null;
                var maskTimeList = null;
                if (aligned) {
                    easingFrames = positionFrames ? positionFrames : scaleFrames;
                    maskTimeList = this.getMatteMaskTimeList([positionFrames, scaleFrames]);
                }
                else {
                    // 位移与缩放的关键帧结构不一致：改为逐帧采样 + 线性插值（精确到一帧），避免用错缓动。
                    maskTimeList = [];
                    var step = this.frameDuration > 0 ? this.frameDuration : (1 / 30);
                    for (var t = this.startTime; t < this.endTime - 0.000001; t += step) {
                        maskTimeList.push(t);
                    }
                    maskTimeList.push(this.endTime);
                }
                keyframesCode += "@keyframes ".concat(maskAnimName, " {\n");
                for (var mi = 0; mi < maskTimeList.length; mi++) {
                    var maskTime = maskTimeList[mi];
                    var maskPercent = this.getCssAnimPercentOfTime(maskTime);
                    keyframesCode += "\t".concat(maskPercent, "% {\n");
                    keyframesCode += this.getMaskRectDeclarations(this.getMaskRectAtTime(maskTime), 0, 0, '\t\t');
                    if (easingFrames && maskPercent < 100) {
                        for (var ei = 0; ei < easingFrames.length; ei++) {
                            if (Math.abs(easingFrames[ei].time - maskTime) < 0.000001 && !Utils.isLinearEase(easingFrames[ei].bezier)) {
                                keyframesCode += "\t\tanimation-timing-function: cubic-bezier(".concat(easingFrames[ei].bezier.join(', '), ");\n");
                                break;
                            }
                        }
                    }
                    keyframesCode += "\t}\n";
                }
                keyframesCode += "}\n";
                animList.push(this.getMatteAnimTiming(maskAnimName));
            }
            // —— mask 轨：序列帧遮罩（与位移/缩放互斥，已在 checkMatteIndependentLimits 拦住）——
            if (isSprite) {
                var spriteAnimName = "".concat(wrapperClass, "_sprite_anim");
                var spriteDelay = Utils.round(this.startTime - Math.max(0, this.workAreaStart), 3);
                // 时序：只有当「循环动画」勾选时才把前导延时并进 totalDuration。
                // 勾选时属性动画同为「工作区时长 + infinite」，sprite 必须同周期才不错轨；
                // 未勾选时属性动画只跑一次，sprite 独自 infinite，此时并进 duration 会让
                // 关键帧里的"首帧保持"每轮重放（首帧占两个槽位 + 循环开头定格），详见 getCssItemCode 处的说明。
                var usePreDelay = this.loopSprite && spriteDelay > 0 && this.isLoopAnim;
                var totalDuration = bgSrc.duration;
                if (usePreDelay) {
                    if (this.isLoopAnim) {
                        totalDuration = this.workAreaEnd - this.workAreaStart;
                    }
                    else {
                        totalDuration = bgSrc.duration + spriteDelay;
                    }
                    if (totalDuration <= 0) {
                        totalDuration = bgSrc.duration;
                        usePreDelay = false;
                    }
                }
                keyframesCode += "@keyframes ".concat(spriteAnimName, " {\n");
                var column = bgSrc.column;
                var frameColumn = 0;
                var frameRow = 0;
                if (usePreDelay) {
                    keyframesCode += "\t0% {\n" + this.getMaskRectDeclarations(staticRect, 0, 0, '\t\t') + "\t}\n";
                }
                var allIndex = 0;
                var currentIndex = 0;
                for (var si = 0; si < bgSrc.eachSpriteNum.length; si++) {
                    if (si % 2 == 0) {
                        for (var sj = 0; sj < bgSrc.eachSpriteNum[si]; sj++) {
                            frameColumn = currentIndex % column;
                            frameRow = Math.floor(currentIndex / column);
                            var spritePercent = usePreDelay
                                ? Utils.round(((spriteDelay + allIndex * bgSrc.frameDuration) * 100) / totalDuration, 1)
                                : Utils.round((allIndex * bgSrc.frameDuration * 100) / bgSrc.duration, 1);
                            if (spritePercent > 100) {
                                spritePercent = 100;
                            }
                            keyframesCode += "\t".concat(spritePercent, "% {\n") + this.getMaskRectDeclarations(staticRect, frameColumn, frameRow, '\t\t') + "\t}\n";
                            currentIndex++;
                            allIndex++;
                        }
                    }
                    else {
                        allIndex += bgSrc.eachSpriteNum[si];
                    }
                }
                keyframesCode += "\t100% {\n" + this.getMaskRectDeclarations(staticRect, frameColumn, frameRow, '\t\t') + "\t}\n";
                keyframesCode += "}\n";
                var spriteTiming = "".concat(spriteAnimName, " ").concat(Utils.round(usePreDelay ? totalDuration : bgSrc.duration, 3), "s ").concat(usePreDelay ? 0 : spriteDelay, "s steps(1) ").concat(this.loopSprite ? 'infinite normal' : 'both');
                animList.push(spriteTiming);
            }
            // —— opacity 轨：AE Alpha 遮罩里"遮罩整层透明度"等价于"内容整体透明度"（alpha 相乘）——
            if (opacityFrames) {
                var opacityAnimName = "".concat(wrapperClass, "_opacity_anim");
                var opacityTimeList = this.getMatteMaskTimeList([opacityFrames]);
                keyframesCode += "@keyframes ".concat(opacityAnimName, " {\n");
                for (var oi = 0; oi < opacityTimeList.length; oi++) {
                    var opacityTime = opacityTimeList[oi];
                    var opacityPercent = this.getCssAnimPercentOfTime(opacityTime);
                    var opacityValue = this.frameData.getValueAtTimeAfterCorrect(PropertyName.Opacity, opacityTime);
                    keyframesCode += "\t".concat(opacityPercent, "% {\n\t\topacity: ").concat(Utils.round(opacityValue[0], 4), ";\n");
                    if (opacityPercent < 100) {
                        for (var oe = 0; oe < opacityFrames.length; oe++) {
                            if (Math.abs(opacityFrames[oe].time - opacityTime) < 0.000001 && !Utils.isLinearEase(opacityFrames[oe].bezier)) {
                                keyframesCode += "\t\tanimation-timing-function: cubic-bezier(".concat(opacityFrames[oe].bezier.join(', '), ");\n");
                                break;
                            }
                        }
                    }
                    keyframesCode += "\t}\n";
                }
                keyframesCode += "}\n";
                animList.push(this.getMatteAnimTiming(opacityAnimName));
            }
            var cssCode = "\n/* 遮罩包裹层（遮罩独立动画）：遮罩层=".concat(this.layer.name, " */\n.").concat(wrapperClass, "\n{\n    position: absolute;\n    left: 0;\n    top: 0;\n    width: ").concat(Utils.getValueWithUnit(containerWidth * this.sizeMultiple, 0, this.unit), ";\n    height: ").concat(Utils.getValueWithUnit(containerHeight * this.sizeMultiple, 0, this.unit), ";\n");
            // 包裹层是覆盖整个容器的整层元素：不拦截点击，交互交还给内部内容 div（内容 div 单独补 pointer-events:auto，见 getCSSCode）。
            cssCode += "\tpointer-events: none;\n";
            cssCode += "\t-webkit-mask-repeat: no-repeat;\n\tmask-repeat: no-repeat;\n";
            cssCode += "\t-webkit-mask-image: url(\"".concat(bgSrc.cssImagePath, "\");\n\tmask-image: url(\"").concat(bgSrc.cssImagePath, "\");\n");
            cssCode += this.getMaskRectDeclarations(staticRect, 0, 0, '\t');
            if (zIndexValue !== undefined) {
                cssCode += "\tz-index: ".concat(zIndexValue, ";\n");
            }
            if (!opacityFrames && this.realOpacity != 1) {
                cssCode += "\topacity: ".concat(Utils.round(this.realOpacity, 4), ";\n");
            }
            if (animList.length > 0) {
                cssCode += "\tanimation: ".concat(animList.join(', '), ";\n");
            }
            cssCode += "}\n\n";
            return cssCode + keyframesCode;
        };
        WebCssLayerObj.prototype.getCssItemCode = function (isSubComp) {
            var cssCode = '';
            var background = '';
            var backgroundSize = '';
            var propertyAnim = this.getPropertyAnimCommand();
            
            var useIndependentProperties = this.usesIndependentTransformProps();

            var spriteAnim = '';
            var bgSrc = this.backgroundSource;
            if (bgSrc) {
                var spriteNameWithoutExt = bgSrc.spriteName.substring(0, bgSrc.spriteName.indexOf('.'));
                background = "url(\"".concat(bgSrc.cssImagePath, "\")");
                if ('saveImageType' in bgSrc) {
                    backgroundSize = "100% 100%";
                }
                else {
                    backgroundSize = "".concat(bgSrc.column, "00% ").concat(bgSrc.raw, "00%");
                    var spriteDelay = Utils.round(this.startTime - Math.max(0, this.workAreaStart), 3);
                    // 前导延时的两种表达方式，取决于「循环动画」是否勾选（见 getPropertyAnimCommand 1485 行）：
                    //
                    // · 勾选循环动画：图层所有属性动画都是「工作区时长 + infinite」，sprite 必须用**同一时长**
                    //   才能与 transform/opacity 逐轮对齐（否则 sprite 按自身素材时长循环、属性动画按工作区时长循环，
                    //   两轨每轮错开、越播越偏）。此时把延时并进 duration（spriteDuration = 工作区时长、delay 归零），
                    //   并在关键帧里补一段"首帧保持"来占住前导区间——保持段与属性动画同周期，是正确的。
                    //
                    // · 未勾选循环动画：属性动画是「图层时长 + delay + both」，**只跑一次**；sprite 若因标记的
                    //   「循环」而为 infinite，就变成"独自无限循环"。这时再并进 duration，那段"首帧保持"会被
                    //   **每轮循环重放**：首帧连续占两个槽位（保持段 + 它自己的帧槽）、循环开头定格 →
                    //   现象即"播到尾部有个重复帧"与"顿卡"。
                    //   改用 animation-delay（只在首轮生效）+ 素材自身时长，循环接缝无缝 —— 与官方 AETools4.6.32 一致。
                    var spriteDuration = bgSrc.duration;
                    if (this.loopSprite && spriteDelay > 0 && this.isLoopAnim) {
                        spriteDuration = this.workAreaEnd - this.workAreaStart;
                        spriteDelay = 0;
                    }
                    spriteAnim = "".concat(spriteNameWithoutExt, " ").concat(Utils.round(spriteDuration, 3), "s ").concat(spriteDelay, "s steps(1) ").concat(this.loopSprite ? 'infinite normal' : 'both');
                }
            }
            else if (this.backgroundColor) {
                background = this.backgroundColor;
            }
            var currentLeft = '';
            var currentTop = '';
            var currentWidth = '';
            var currentHeight = '';
            var scaleMultiple = 1;
            // left/top 与构造函数同精度（3D 保留小数，2D 取整）；width/height 保持整数（不影响锚点，避免背景插值模糊）。
            var _curPosPrec = this.threeDLayer ? 3 : 0;
            if (this.isSpriteAnim()) {
                currentLeft = Utils.getValueWithUnit(this.left * this.sizeMultiple - this.imageWidth * this.origin[0] * (1 - this.sizeMultiple), _curPosPrec, this.unit);
                currentTop = Utils.getValueWithUnit(this.top * this.sizeMultiple - this.imageHeight * this.origin[1] * (1 - this.sizeMultiple), _curPosPrec, this.unit);
                currentWidth = Utils.getValueWithUnit(this.imageWidth, 0, this.unit);
                currentHeight = Utils.getValueWithUnit(this.imageHeight, 0, this.unit);
                scaleMultiple = this.sizeMultiple;
            }
            else {
                currentLeft = Utils.getValueWithUnit(this.left * this.sizeMultiple, _curPosPrec, this.unit);
                currentTop = Utils.getValueWithUnit(this.top * this.sizeMultiple, _curPosPrec, this.unit);
                currentWidth = Utils.getValueWithUnit(this.imageWidth * this.sizeMultiple, 0, this.unit);
                currentHeight = Utils.getValueWithUnit(this.imageHeight * this.sizeMultiple, 0, this.unit);
            }
            cssCode += "\n/* \u8282\u70B9\u540D\uFF1A".concat(this.layer.name, " */\n.").concat(this.getNodeName(), "\n{\n    position: absolute;\n    left: ").concat(currentLeft, ";\n    top: ").concat(currentTop, ";\n    height: ").concat(currentHeight, ";\n    width: ").concat(currentWidth, ";\n    mix-blend-mode: ").concat(this.blendingMode, ";\n");
            if (this.blurInfo) {
                // \u9AD8\u65AF\u6A21\u7CCA\uFF08Bug17\uFF09\uFF1Afilter: blur(Npx)\u3002\u9759\u6001\u503C=startTime \u5904\u503C\uFF08\u52A8\u753B\u65F6\u4E3A\u9996\u5E27\u8854\u63A5\u503C\uFF09\uFF1B\u6709 filter \u52A8\u753B\u65F6\u88AB keyframes/TweenLite \u8986\u76D6\u3002
                // \u5355\u4F4D\u56FA\u5B9A px\uFF08\u6A21\u7CCA\u662F\u6548\u679C\u534A\u5F84\uFF0C\u4E0D\u968F\u5B57\u4F53\u7F29\u653E\uFF09\uFF1B\u4E58 sizeMultiple \u4E0E\u5408\u6210\u7F29\u653E\u4E00\u81F4\u3002
                // \u6570\u503C\u6362\u7B97\uFF1AAE Gaussian Blur \u7684\u6A21\u7CCA\u5EA6\u4E0E CSS blur() \u89C6\u89C9\u4E0D\u4E00\u81F4\uFF0C\u5148\u6309\u7528\u6237\u8981\u6C42 \u00F72\uFF08AE 35 \u2248 CSS blur(17.5px)\uFF09\u3002
                var blurStaticValue = this.blurInfo.isAnim ? this.blurInfo.keyframes[0].value : this.blurInfo.value;
                if (blurStaticValue > 0) {
                    cssCode += "\tfilter: blur(".concat(Utils.round(blurStaticValue * 0.5 * this.sizeMultiple, 3), "px);\n");
                }
            }
            if (this.needZIndex && !this.isTrackMatte && !this.threeDLayer) {
                // z \u5E8F\u4E0E AE \u4E00\u81F4\uFF08Bug14\uFF09\uFF1A\u7A7F\u63D2\u5E03\u5C40\uFF08\u88AB\u906E\u7F69\u5C42/\u4EE3\u7406\u94FE\u5939\u5728\u5176\u4ED6\u56FE\u5C42\u4E4B\u95F4\uFF09\u4E0B\uFF0CDOM \u5D4C\u5957\u7ED8\u5236\u987A\u5E8F \u2260 AE \u65F6\u95F4\u8F74\u987A\u5E8F\uFF0C
                // \u663E\u5F0F z-index = 1000 - \u56FE\u5C42index \u5F3A\u5236\u6309 AE \u9762\u677F\u5E8F\u7ED8\u5236\uFF08index \u8D8A\u5C0F\u8D8A\u9760\u524D\uFF09\u3002
                // \u906E\u7F69\u5C42 div \u4E0D\u8BBE\uFF1A\u907F\u514D\u521B\u5EFA stacking context\uFF0C\u88AB\u906E\u7F69\u5C42\u624D\u80FD\u76F4\u63A5\u53C2\u4E0E\u4E0A\u5C42\u6392\u5E8F\u3001\u4E0E\u7A7F\u63D2\u5C42\u7CBE\u786E\u6DF7\u6392\uFF1B
                // 3D \u5C42\u4E0D\u8BBE\uFF1Az-index \u4F1A\u5F3A\u5236 flattening\uFF0C\u7834\u574F preserve-3d \u94FE\u3002
                cssCode += "\tz-index: ".concat(this.zIndex !== undefined ? this.zIndex : (1000 - this.layer.index), ";\n");
            }
            if (isSubComp) {
                cssCode += '\toverflow:hidden;\n';
            }
            if (!this.isProxy) {
                // 代理节点只模拟父级变换，不继承 opacity（AE 中子图层不继承父级透明度）
                if (this.animStartsLate || this.startTime > this.workAreaStart) {
                    // Bug24：JS 动画关键帧晚于图层起点时动画前隐藏（静态位置是动画末态 realPosition，
                    // 与 AE"动画前显示首帧值"不一致 → 第一帧异常出现；隐藏后动画首帧处补 opacity 瞬间显示）。
                    cssCode += '\topacity: 0;\n';
                }
                else {
                    if (this.startOpacity != 1) {
                        cssCode += "\topacity: ".concat(this.startOpacity, ";\n");
                    }
                }
            }
            if (this.threeDLayer) {
                if (this.origin[0] != 0.5 || this.origin[1] != 0.5 || this.origin[2] != 0) {
                    // transform-origin 百分比不能用整数取整：整数取整会让旋转/缩放中心偏离 AE 锚点最多 0.5%*宽（300px 图层约 1.5px）。
                    // 对垂直屏幕的图层（如 rotateY 90 度）这点偏差在透视下会变成一条可见细缝，且越靠近观察者越明显；
                    // 保留 4 位小数可让 CSS 的旋转中心与 AE 锚点对齐，细缝消失。
                    cssCode += "\ttransform-origin: ".concat(Utils.round(this.origin[0] * 100, 4), "% ").concat(Utils.round(this.origin[1] * 100, 4), "% ").concat(Utils.getValueWithUnit(-this.origin[2] * this.sizeMultiple, 3, this.unit), ";\n");
                }
                cssCode += '\ttransform-style: preserve-3d;\n';
                
                if (useIndependentProperties) {
                    var positionIsAnimated3D = (this.transformBezierFrameInfos && this.transformBezierFrameInfos[PropertyName.Position]) ||
                        (this.allNormalFrameInfos && this.allNormalFrameInfos[PropertyName.Position]);
                    var positionInAnimGroups = false;
                    var baseTransformGroups = this.ensureStaticZInTransformGroups(this.getTransformPropertyGroups());
                    if (baseTransformGroups) {
                        for (var bg = 0; bg < baseTransformGroups.length; bg++) {
                            if (Utils.isInArray(PropertyName.Position, baseTransformGroups[bg])) {
                                positionInAnimGroups = true;
                                break;
                            }
                        }
                    }
                    // 关键帧会输出 Position（位置动画或静态 Z 补全）时不再在基础样式里写 translate，
                    // 否则独立属性 translate 会与关键帧里的 transform 简写叠加，导致 Z 偏移翻倍。
                    if (!positionIsAnimated3D && !positionInAnimGroups && this.realPosition && this.realPosition.length > 2) {
                        // 深度平移 = position.z − anchor.z（不是 position.z）。div 平面默认在 z=0，但源内容相对锚点有
                        // anchor.z 的偏移，缩放/旋转又关于锚点，故须把 (position.z−anchor.z) 作为基准深度，否则 anchor.z≠0 时
                        // 整层深度错 anchor.z，在透视下表现为 xy/缩放整体错位（已用浏览器透视容器离线验证）。
                        var staticZIndependent = (this.realPosition[2] - this.origin[2]) * this.sizeMultiple;
                        if (staticZIndependent != 0) {
                            // AE 与 CSS 的 Z 轴方向相反：AE 中 Z 越大越远离屏幕，CSS 中 translate 的 z 越大越靠近屏幕，导出时需要取反。
                            cssCode += "\ttranslate: 0 0 ".concat(Utils.getValueWithUnit(-staticZIndependent, 0, this.unit), ";\n");
                        }
                    }
                    var scaleIsAnimated3D = (this.transformBezierFrameInfos && this.transformBezierFrameInfos[PropertyName.Scale]) ||
                        (this.allNormalFrameInfos && this.allNormalFrameInfos[PropertyName.Scale]);
                    if (!scaleIsAnimated3D && (this.startScale[0] != 1 || this.startScale[1] != 1 || this.startScale[2] != 1 || scaleMultiple != 1)) {
                         cssCode += "\tscale: ".concat(Utils.round(this.startScale[0] * scaleMultiple, 4), " ").concat(Utils.round(this.startScale[1] * scaleMultiple, 4), " ").concat(Utils.round(this.startScale[2] * scaleMultiple, 4), ";\n");
                    }
                    if (this.startRotate[0] != 0) {
                        cssCode += "\trotate: x ".concat(Utils.round(-this.startRotate[0], 1), "deg;\n");
                    }
                    if (this.startRotate[1] != 0) {
                        cssCode += "\trotate: y ".concat(Utils.round(-this.startRotate[1], 1), "deg;\n");
                    }
                    if (this.startRotate[2] != 0) {
                        cssCode += "\trotate: z ".concat(Utils.round(this.startRotate[2], 1), "deg;\n");
                    }
                } else {
                    var staticZ = 0;
                    if (this.realPosition && this.realPosition.length > 2) {
                        // 深度平移 = position.z − anchor.z（详见独立属性分支注释）；anchor.z≠0 时必须计入锚点深度。
                        staticZ = (this.realPosition[2] - this.origin[2]) * this.sizeMultiple;
                    }
                    if (this.startRotate[0] != 0 ||
                        this.startRotate[1] != 0 ||
                        this.startRotate[2] != 0 ||
                        this.startScale[0] != 1 ||
                        this.startScale[1] != 1 ||
                        this.startScale[2] != 1 ||
                        staticZ != 0 ||
                        scaleMultiple != 1) {
                        cssCode += '\ttransform:';
                        if (staticZ != 0) {
                            cssCode += " translateZ(".concat(Utils.getValueWithUnit(-staticZ, 0, this.unit), ")");
                        }
                        if (this.startRotate[0] != 0) {
                            cssCode += " rotateX(".concat(Utils.round(-this.startRotate[0], 1), "deg)");
                        }
                        if (this.startRotate[1] != 0) {
                            cssCode += " rotateY(".concat(Utils.round(-this.startRotate[1], 1), "deg)");
                        }
                        if (this.startRotate[2] != 0) {
                            cssCode += " rotateZ(".concat(Utils.round(this.startRotate[2], 1), "deg)");
                        }
                        if (this.startScale[0] != 1 || this.startScale[1] != 1 || this.startScale[2] != 1 || scaleMultiple != 1) {
                            cssCode += " scale3d(".concat(Utils.round(this.startScale[0] * scaleMultiple, 4), ", ").concat(Utils.round(this.startScale[1] * scaleMultiple, 4), ", ").concat(Utils.round(this.startScale[2] * scaleMultiple, 4), ")");
                        }
                        cssCode += ';\n';
                    }
                }
            }
            else {
                if (this.origin[0] != 0.5 || this.origin[1] != 0.5) {
                    // 同三维分支：transform-origin 百分比保留 4 位小数，避免旋转中心取整偏差（详见三维分支注释）。
                    cssCode += "\ttransform-origin: ".concat(Utils.round(this.origin[0] * 100, 4), "% ").concat(Utils.round(this.origin[1] * 100, 4), "%;\n");
                }
                
                if (useIndependentProperties) {
                    var scaleIsAnimated2D = (this.transformBezierFrameInfos && this.transformBezierFrameInfos[PropertyName.Scale]) ||
                        (this.allNormalFrameInfos && this.allNormalFrameInfos[PropertyName.Scale]);
                    if (!scaleIsAnimated2D && (this.startScale[0] != 1 || this.startScale[1] != 1 || scaleMultiple != 1)) {
                        cssCode += "\tscale: ".concat(Utils.round(this.startScale[0] * scaleMultiple, 4), " ").concat(Utils.round(this.startScale[1] * scaleMultiple, 4), ";\n");
                    }
                    if (this.startRotate[0] != 0) {
                        cssCode += "\trotate: ".concat(this.startRotate[0], "deg;\n");
                    }
                } else {
                    if (this.startRotate[0] != 0 || this.startScale[0] != 1 || this.startScale[1] != 1 || scaleMultiple != 1) {
                        cssCode += '\ttransform:';
                        if (this.startRotate[0] != 0) {
                            cssCode += " rotate(".concat(this.startRotate[0], "deg)");
                        }
                        if (this.startScale[0] != 1 || this.startScale[1] != 1 || scaleMultiple != 1) {
                            cssCode += " scale(".concat(Utils.round(this.startScale[0] * scaleMultiple, 4), ", ").concat(Utils.round(this.startScale[1] * scaleMultiple, 4), ")");
                        }
                        cssCode += ';\n';
                    }
                }
            }
            var animation = propertyAnim;
            if (!this.isInSvgDiv) {
                if (spriteAnim.length > 0) {
                    if (animation.length > 0) {
                        animation += ', ';
                    }
                    animation += spriteAnim;
                }
            }
            if (animation.length > 0) {
                cssCode += "\tanimation: ".concat(animation, ";\n");
            }
            if (!this.isInSvgDiv && background.length > 0) {
                if (this.isTrackMatte) {
                    cssCode += "\t-webkit-mask-image: ".concat(background, ";\n\tmask-image: ").concat(background, ";\n\t-webkit-mask-repeat: no-repeat;\n\tmask-repeat: no-repeat;\n\t-webkit-mask-position: 0 0;\n\tmask-position: 0 0;\n");
                    if (backgroundSize.length > 0) {
                        cssCode += "\t-webkit-mask-size: ".concat(backgroundSize, ";\n\tmask-size: ").concat(backgroundSize, ";\n");
                    }
                }
                else {
                    cssCode += "\tbackground: ".concat(background, ";\n");
                    if (backgroundSize.length > 0) {
                        cssCode += "\tbackground-size: ".concat(backgroundSize, ";\n");
                    }
                }
            }
            cssCode += '}\n\n';
            if (this.isInSvgDiv) {
                var animation_1 = spriteAnim;
                cssCode += ".".concat(this.getNodeName(), "-under-svg\n{\n    height: ").concat(this.imageHeight, "px;/* no */\n    width: ").concat(this.imageWidth, "px;/* no */\n    font-size: 0;\n");
                if (animation_1.length > 0) {
                    cssCode += "\tanimation: ".concat(animation_1, ";\n");
                }
                if (background.length > 0) {
                    if (this.isTrackMatte) {
                        cssCode += "\t-webkit-mask-image: ".concat(background, ";\n\tmask-image: ").concat(background, ";\n\t-webkit-mask-repeat: no-repeat;\n\tmask-repeat: no-repeat;\n\t-webkit-mask-position: 0 0;\n\tmask-position: 0 0;\n");
                        if (backgroundSize.length > 0) {
                            cssCode += "\t-webkit-mask-size: ".concat(backgroundSize, ";\n\tmask-size: ").concat(backgroundSize, ";\n");
                        }
                    }
                    else {
                        cssCode += "\tbackground: ".concat(background, ";\n");
                        if (backgroundSize.length > 0) {
                            cssCode += "\tbackground-size: ".concat(backgroundSize, ";\n");
                        }
                    }
                }
                cssCode += '}\n\n';
            }
            return cssCode;
        };
        WebCssLayerObj.prototype.getCSSPropertyAnimCode = function () {
            var cssCode = '';
            var linearBezier = [0, 0, 1, 1];
            var codeList = [];
            // 与基础样式（getCssItemCode）共用同一表征判定，避免“基础独立属性 + 关键帧简写”叠加导致旋转/缩放翻倍或方向反转。
            var useIndependentProps = this.usesIndependentTransformProps();
            if (this.allNormalFrameInfos) {
                var transformPropertyNames = [];
                var opacityPropertyName = undefined;
                for (var allNormalFrameInfosKey in this.allNormalFrameInfos) {
                    if (allNormalFrameInfosKey == PropertyName.Opacity) {
                        opacityPropertyName = PropertyName.Opacity;
                    }
                    else {
                        transformPropertyNames.push(allNormalFrameInfosKey);
                    }
                }
                this.getCorrectTransformPropertyNames(transformPropertyNames);
                var timeList = this.frameData.getTimeListFromSimpleFrameValue(this.allNormalFrameInfos);
                if (timeList[0] != this.startTime) {
                    if (Math.abs(timeList[0] - this.startTime) < 0.01) {
                        timeList[0] = this.startTime;
                    }
                    else {
                        timeList.splice(0, 0, this.startTime);
                    }
                }
                if (timeList[timeList.length - 1] != this.endTime) {
                    if (Math.abs(timeList[timeList.length - 1] - this.endTime) < 0.01) {
                        timeList[timeList.length - 1] = this.endTime;
                    }
                    else {
                        timeList.push(this.endTime);
                    }
                }
                for (var i = 0; i < timeList.length; i++) {
                    var code = this.getCssAnimationSingleFrameCode(timeList[i], transformPropertyNames, opacityPropertyName, undefined, useIndependentProps);
                    codeList.push(code);
                }
                if (this.opacityBezierFrameInfos == undefined && this.needToAddFirstAndLastCSSAnimFrame()) {
                    this.insertFirstOpacitySimpleFrameCode(codeList);
                    this.insertLastOpacitySimpleFrameCode(codeList);
                }
            }
            else {
                if (this.opacityBezierFrameInfos == undefined && this.needToAddFirstAndLastCSSAnimFrame()) {
                    this.insertFirstOpacitySimpleFrameCode(codeList);
                    this.insertLastOpacitySimpleFrameCode(codeList);
                }
            }
            if (codeList.length > 0) {
                cssCode += "@keyframes ".concat(this.getNodeName(), "_anim {\n");
                for (var i = 0; i < codeList.length; i++) {
                    cssCode += this.getCssAnimationSingleFrameStringFromCode(codeList[i]);
                }
                cssCode += '}\n';
            }
            
            var transformGroups = this.ensureStaticZInTransformGroups(this.getTransformPropertyGroups());
            if (transformGroups) {
                var useIndependentPropertiesForName = transformGroups.length > 1;
                var hasNormalTransform = false;
                if (this.allNormalFrameInfos) {
                    for (var k in this.allNormalFrameInfos) {
                        if (k != PropertyName.Opacity) {
                            hasNormalTransform = true;
                            break;
                        }
                    }
                }
                var useIndependentPropertiesForFrames = useIndependentProps;
                
                for (var g = 0; g < transformGroups.length; g++) {
                    var transformPropertyNames = transformGroups[g];
                    var singleFrameInfos = this.transformBezierFrameInfos[transformPropertyNames[0]]; // 组内所有属性的时间点一致，取第一个即可

                    var animName = "";
                    if (!useIndependentPropertiesForName) {
                        animName = "".concat(this.getNodeName(), "_transform_bezier_anim");
                    } else {
                        var suffix = "";
                        if (transformPropertyNames.length == 1) {
                            suffix = this.getPropertySuffix(transformPropertyNames[0]);
                        } else {
                            for (var j = 0; j < transformPropertyNames.length; j++) {
                                suffix += this.getPropertySuffix(transformPropertyNames[j]);
                            }
                        }
                        animName = this.getNodeName() + "_transform_bezier_anim" + suffix;
                    }

                    var timeList = [];
                    for(var k=0; k<singleFrameInfos.length; k++) {
                        timeList.push(singleFrameInfos[k].time);
                    }
                    
                    cssCode += "@keyframes ".concat(animName, " {\n");
                    
                    if (timeList[0] != this.startTime) {
                        if (Math.abs(timeList[0] - this.startTime) < 0.01) {
                            timeList[0] = this.startTime;
                        }
                        else {
                            cssCode += this.getCssAnimationSingleFrameString(this.startTime, transformPropertyNames, undefined, linearBezier, useIndependentPropertiesForFrames);
                        }
                    }
                    if (timeList[timeList.length - 1] != this.endTime &&
                        Math.abs(timeList[timeList.length - 1] - this.endTime) < 0.01) {
                        timeList[timeList.length - 1] = this.endTime;
                    }
                    for (var i = 0; i < timeList.length; i++) {
                        cssCode += this.getCssAnimationSingleFrameString(timeList[i], transformPropertyNames, undefined, singleFrameInfos[i].bezier, useIndependentPropertiesForFrames);
                    }
                    if (timeList[timeList.length - 1] < this.endTime) {
                        cssCode += this.getCssAnimationSingleFrameString(this.endTime, transformPropertyNames, undefined, undefined, useIndependentPropertiesForFrames);
                    }
                    cssCode += '}\n';
                }
            }
            if (this.opacityBezierFrameInfos) {
                var codeList_1 = [];
                if (round(this.opacityBezierFrameInfos[0].time, 6) > round(this.startTime, 6)) {
                    var code = this.getCssAnimationSingleFrameCode(this.startTime, [], PropertyName.Opacity, linearBezier);
                    codeList_1.push(code);
                }
                for (var i = 0; i < this.opacityBezierFrameInfos.length; i++) {
                    var frameInfo = this.opacityBezierFrameInfos[i];
                    var code = this.getCssAnimationSingleFrameCode(frameInfo.time, [], PropertyName.Opacity, frameInfo.bezier);
                    codeList_1.push(code);
                }
                if (this.opacityBezierFrameInfos[this.opacityBezierFrameInfos.length - 1].time < this.endTime) {
                    var code = this.getCssAnimationSingleFrameCode(this.endTime, [], PropertyName.Opacity);
                    codeList_1.push(code);
                }
                if (this.needToAddFirstAndLastCSSAnimFrame()) {
                    this.insertFirstOpacitySimpleFrameCode(codeList_1);
                    this.insertLastOpacitySimpleFrameCode(codeList_1);
                }
                cssCode += "@keyframes ".concat(this.getNodeName(), "_opacity_bezier_anim {\n");
                for (var i = 0; i < codeList_1.length; i++) {
                    cssCode += this.getCssAnimationSingleFrameStringFromCode(codeList_1[i]);
                }
                cssCode += '}\n';
            }
            // 高斯模糊动画（Bug17）：blur 关键帧 → 独立 @keyframes <nodeName>_filter_anim（CSS keyframes 段间为线性插值）。
            // 数值换算：AE 模糊度 ÷2（与基础样式一致，见 getCssItemCode 注释）。
            // 0%/100% 帧（Bug18）：首关键帧晚于动画起点时补 0% 帧（动画前保持首帧值）；末关键帧早于动画结束时补 100% 帧
            // （动画结束后保持末帧值，否则 animation 结束后回退基础样式 blur(首帧值)，表现为"动画末尾模糊倒放"）。
            if (this.blurInfo && this.blurInfo.isAnim) {
                var blurKeyframesList = this.blurInfo.keyframes;
                cssCode += "@keyframes ".concat(this.getNodeName(), "_filter_anim {\n");
                var blurFirstValue = Utils.round(blurKeyframesList[0].value * 0.5 * this.sizeMultiple, 3);
                if (blurKeyframesList[0].time > this.startTime + 0.01) {
                    cssCode += "\t0% {\n\t\tfilter: blur(".concat(blurFirstValue, "px);\n\t}\n");
                }
                for (var bfi = 0; bfi < blurKeyframesList.length; bfi++) {
                    var blurFrame = blurKeyframesList[bfi];
                    var blurPercent = this.getCssAnimPercentOfTime(blurFrame.time);
                    cssCode += "\t".concat(blurPercent, "% {\n\t\tfilter: blur(").concat(Utils.round(blurFrame.value * 0.5 * this.sizeMultiple, 3), "px);\n\t}\n");
                }
                var blurLastValue = Utils.round(blurKeyframesList[blurKeyframesList.length - 1].value * 0.5 * this.sizeMultiple, 3);
                if (blurKeyframesList[blurKeyframesList.length - 1].time < this.endTime - 0.01) {
                    cssCode += "\t100% {\n\t\tfilter: blur(".concat(blurLastValue, "px);\n\t}\n");
                }
                cssCode += '}\n';
            }
            return cssCode;
        };
        WebCssLayerObj.prototype.getCSSBackgroundAnimCode = function () {
            var cssCode = '';
            var bgSrc = this.backgroundSource;
            if (bgSrc && !('saveImageType' in bgSrc)) {
                var column = bgSrc.column;
                var spriteNameWithoutExt = bgSrc.spriteName.substring(0, bgSrc.spriteName.indexOf('.'));
                cssCode = '@keyframes ' + spriteNameWithoutExt + ' {\n';
                var x = 0;
                var y = 0;
                var percent = 0;
                var positionString = '';
                var tempUnit = this.isInSvgDiv && this.unit == Unit.REM ? Unit.PX : this.unit;
                var spriteDelay = Utils.round(this.startTime - Math.max(0, this.workAreaStart), 3);
                // 时序：只在「循环动画」勾选时用"关键帧里的首帧保持"表达前导延时。
                // 勾选时属性动画同为「工作区时长 + infinite」，sprite 必须同周期才不错轨（这是该段逻辑原本的目的）；
                // 未勾选时属性动画只跑一次（both），sprite 却因标记的「循环」而 infinite —— 此时若仍并进 duration，
                // 那段保持会被**每轮循环重放**，首帧连续占两个槽位、循环开头定格，现象即"播到尾部有个重复帧"+"顿卡"。
                // 未勾选时改用 animation-delay（只在首轮生效）+ 素材自身时长，接缝无缝（= 官方 AETools4.6.32 行为）。
                var usePreDelay = this.loopSprite && spriteDelay > 0 && this.isLoopAnim;
                var totalDuration = bgSrc.duration;
                if (usePreDelay) {
                    if (this.isLoopAnim) {
                        totalDuration = this.workAreaEnd - this.workAreaStart;
                    }
                    else {
                        totalDuration = bgSrc.duration + spriteDelay;
                    }
                    if (totalDuration <= 0) {
                        totalDuration = bgSrc.duration;
                        usePreDelay = false;
                    }
                }
                if (usePreDelay) {
                    var firstPos = "".concat(Utils.getValueWithUnit(0, 0, tempUnit), " ").concat(Utils.getValueWithUnit(0, 0, tempUnit), "; ").concat(this.isInSvgDiv ? '/* no */' : '');
                    if (this.isTrackMatte) {
                        cssCode += "\t0% {\n\t\tmask-position: ".concat(firstPos, "\n\t\t-webkit-mask-position: ").concat(firstPos, "\n\t}\n");
                    }
                    else {
                        cssCode += "\t0% {\n\t\tbackground-position: ".concat(firstPos, "\n\t}\n");
                    }
                }
                var allIndex = 0;
                var currentIndex = 0;
                for (var i = 0; i < bgSrc.eachSpriteNum.length; i++) {
                    if (i % 2 == 0) {
                        for (var j = 0; j < bgSrc.eachSpriteNum[i]; j++) {
                            x = (currentIndex % column) * Math.abs(this.imageWidth) * -1;
                            y = Math.floor(currentIndex / column) * Math.abs(this.imageHeight) * -1;
                            if (usePreDelay) {
                                percent = Utils.round(((spriteDelay + allIndex * bgSrc.frameDuration) * 100) / totalDuration, 1);
                            }
                            else {
                                percent = Utils.round((allIndex * bgSrc.frameDuration * 100) / bgSrc.duration, 1);
                            }
                            if (percent > 100) {
                                percent = 100;
                            }
                            positionString = "".concat(Utils.getValueWithUnit(x, 0, tempUnit), " ").concat(Utils.getValueWithUnit(y, 0, tempUnit), "; ").concat(this.isInSvgDiv ? '/* no */' : '');
                            if (this.isTrackMatte) {
                                cssCode += "\t".concat(percent, "% {\n\t\tmask-position: ").concat(positionString, "\n\t\t-webkit-mask-position: ").concat(positionString, "\n\t}\n");
                            }
                            else {
                                cssCode += "\t".concat(percent, "% {\n\t\tbackground-position: ").concat(positionString, "\n\t}\n");
                            }
                            currentIndex++;
                            allIndex++;
                        }
                    }
                    else {
                        allIndex += bgSrc.eachSpriteNum[i];
                    }
                }
                positionString = "".concat(Utils.getValueWithUnit(x, 0, tempUnit), " ").concat(Utils.getValueWithUnit(y, 0, tempUnit), "; ").concat(this.isInSvgDiv ? '/* no */' : '');
                if (this.isTrackMatte) {
                    cssCode += "\t100% {\n\t\tmask-position: ".concat(positionString, "\n\t\t-webkit-mask-position: ").concat(positionString, "\n\t}\n");
                }
                else {
                    cssCode += "\t100% {\n\t\tbackground-position: ".concat(positionString, "\n\t}\n");
                }
                cssCode += '}\n';
            }
            return cssCode;
        };
        WebCssLayerObj.prototype.getJSPropertyAnimCode = function () {
            return '';
        };
        WebCssLayerObj.prototype.initKeyPropertiesData = function () {
            var allFrameInfos = this.frameData.getKeyPropertyFrameValues(this.startTime, this.endTime);
            this.frameData.correctKeyPropertyFrameValues(allFrameInfos, this.startTime, this.endTime);
            for (var propertyName in allFrameInfos) {
                var keyFrameValues = allFrameInfos[propertyName];
                var hasBezierCurve = false;
                for (var _i = 0, keyFrameValues_1 = keyFrameValues; _i < keyFrameValues_1.length; _i++) {
                    var keyFrameValue = keyFrameValues_1[_i];
                    if (!Utils.isLinearEase(keyFrameValue.bezier)) {
                        if (propertyName == PropertyName.Opacity) {
                            this.opacityBezierFrameInfos = keyFrameValues;
                        }
                        else {
                            if (!this.transformBezierFrameInfos) {
                                this.transformBezierFrameInfos = {};
                            }
                            this.transformBezierFrameInfos[propertyName] = keyFrameValues;
                        }
                        hasBezierCurve = true;
                        break;
                    }
                }
                if (!hasBezierCurve) {
                    if (!this.allNormalFrameInfos) {
                        this.allNormalFrameInfos = {};
                    }
                    this.allNormalFrameInfos[propertyName] = keyFrameValues;
                }
            }
            // 拆分逻辑代码已移至 getCSSPropertyAnimCode
        };
        WebCssLayerObj.prototype.getPropertySuffix = function (propertyName) {
            if (propertyName.indexOf("Position") >= 0) return "_position";
            if (propertyName.indexOf("Scale") >= 0) return "_scale";
            if (propertyName.indexOf("Rotation") >= 0 || propertyName.indexOf("Rotate") >= 0) return "_rotate";
            return "_" + propertyName.replace(/\s+/g, "");
        };
        WebCssLayerObj.prototype.getCssAnimPercentOfTime = function (currentTime) {
            var percent;
            if (this.isLoopAnim) {
                percent = Utils.round(((currentTime - this.workAreaStart) * 100) / (this.workAreaEnd - this.workAreaStart), 2);
            }
            else {
                percent = Utils.round(((currentTime - this.startTime) * 100) / this.duration, 2);
            }
            return percent;
        };
        WebCssLayerObj.prototype.getCssAnimationSingleFrameCode = function (currentTime, transformPropertyNames, opacityPropertyName, bezierValue, useIndependentProperties) {
            if (bezierValue === void 0) { bezierValue = undefined; }
            if (useIndependentProperties === void 0) { useIndependentProperties = false; }
            var percent = this.getCssAnimPercentOfTime(currentTime);
            var transform;
            var opacity;
            var bezier;
            var shouldAddScale = this.isSpriteAnim() && this.sizeMultiple != 1;
            if (transformPropertyNames.length > 0 || shouldAddScale) {
                if (!useIndependentProperties) transform = 'transform:';
                else transform = '';
                
                // 关键帧简写的 transform 函数顺序必须固定为 translate -> rotateX -> rotateY -> rotateZ -> scale，
                // 不能依赖 transformPropertyNames 的迭代顺序。否则一旦 rotate 排在 translate 前面，
                // translate3d 会沿着“已旋转后的本地轴”平移（rotateY 90° 时本地 Z 指向世界 X），
                // 把整张平面甩到旋转中心之外，透视下就变成一条/一块可见的“飞边”，与 AE 不一致。
                // 该顺序与基础样式里的 translateZ→rotateX/Y/Z→scale3d 保持一致，也符合 AE“先定位、再绕锚点旋转/缩放”的模型。
                var CANONICAL_TRANSFORM_ORDER = [PropertyName.Position, PropertyName.XRotation, PropertyName.YRotation, PropertyName.ZRotation, PropertyName.Scale];
                for (var _i = 0; _i < CANONICAL_TRANSFORM_ORDER.length; _i++) {
                    var keyPropertyName = CANONICAL_TRANSFORM_ORDER[_i];
                    if (!Utils.isInArray(keyPropertyName, transformPropertyNames)) continue;
                    var value = this.frameData.getValueAtTimeAfterCorrect(keyPropertyName, currentTime);
                    if (keyPropertyName == PropertyName.Position) {
                        var strValues = [];
                        var length = this.threeDLayer ? 3 : 2;
                        for (var i = 0; i < length; i++) {
                            var offsetValue = value[i] - this.realPosition[i];
                            if (this.threeDLayer && i == 2) {
                                // Z 深度平移 = position.z − anchor.z（与基础样式同口径，详见基础样式注释）。
                                // 关键帧简写会整体覆盖基础样式，故此处也须输出含锚点深度的绝对深度，并取反（AE/CSS Z 方向相反）。
                                offsetValue = -(value[i] - this.origin[2]);
                            }
                            strValues.push(Utils.getValueWithUnit(offsetValue * this.sizeMultiple, 0, this.unit));
                        }
                        if (useIndependentProperties) {
                            if (this.threeDLayer) {
                                transform += "translate: ".concat(strValues.join(' '), ";");
                            } else {
                                transform += "translate: ".concat(strValues.join(' '), ";");
                            }
                        } else {
                            if (this.threeDLayer) {
                                transform += " translate3d(".concat(strValues.join(', '), ")");
                            }
                            else {
                                transform += " translate(".concat(strValues.join(', '), ")");
                            }
                        }
                    }
                    if (keyPropertyName == PropertyName.XRotation) {
                        if (useIndependentProperties) {
                            transform += "rotate: x ".concat(Utils.round(-value[0], 1), "deg;");
                        } else {
                            transform += " rotateX(".concat(Utils.round(-value[0], 1), "deg)");
                        }
                    }
                    if (keyPropertyName == PropertyName.YRotation) {
                        if (useIndependentProperties) {
                            transform += "rotate: y ".concat(Utils.round(-value[0], 1), "deg;");
                        } else {
                            transform += " rotateY(".concat(Utils.round(-value[0], 1), "deg)");
                        }
                    }
                    if (keyPropertyName == PropertyName.ZRotation) {
                        if (this.threeDLayer) {
                            if (useIndependentProperties) {
                                transform += "rotate: z ".concat(Utils.round(value[0], 1), "deg;");
                            } else {
                                transform += " rotateZ(".concat(Utils.round(value[0], 1), "deg)");
                            }
                        }
                        else {
                            if (useIndependentProperties) {
                                transform += "rotate: ".concat(Utils.round(value[0], 1), "deg;");
                            } else {
                                transform += " rotate(".concat(Utils.round(value[0], 1), "deg)");
                            }
                        }
                    }
                    if (keyPropertyName == PropertyName.Scale) {
                        shouldAddScale = false;
                        var scaleMultiple = this.isSpriteAnim() ? this.sizeMultiple : 1;
                        if (useIndependentProperties) {
                            if (this.threeDLayer) {
                                transform += "scale: ".concat(Utils.round(value[0] * scaleMultiple, 4), " ").concat(Utils.round(value[1] * scaleMultiple, 4), " ").concat(Utils.round(value[2] * scaleMultiple, 4), ";");
                            } else {
                                transform += "scale: ".concat(Utils.round(value[0] * scaleMultiple, 4), " ").concat(Utils.round(value[1] * scaleMultiple, 4), ";");
                            }
                        } else {
                            if (this.threeDLayer) {
                                transform += " scale3d(".concat(Utils.round(value[0] * scaleMultiple, 4), ", ").concat(Utils.round(value[1] * scaleMultiple, 4), ", ").concat(Utils.round(value[2] * scaleMultiple, 4), ")");
                            }
                            else {
                                transform += " scale(".concat(Utils.round(value[0] * scaleMultiple, 4), ", ").concat(Utils.round(value[1] * scaleMultiple, 4), ")");
                            }
                        }
                    }
                }
                // 修复：当旋转不在当前动画组中（非动画属性），但图层有非零的静态旋转值时，
                // 需要在 shorthand transform 的关键帧里补上旋转 —— 否则关键帧的 `transform:` 简写会整体
                // 覆盖静态样式里的旋转，动画一开始旋转就变成 0（现象："带初始旋转数值的动画导出旋转数值归零"）。
                // 与下面 scale 的补块同源同因；此前只补了 scale，旋转被漏掉（bezier/缓动路径尤其常见，
                // 因为 AE 默认缓动就落在这条路径上，而普通/线性路径由 getCorrectTransformPropertyNames 兜住了）。
                // 必须放在 scale 之前，维持 translate -> rotate -> scale 的规范顺序（见上面 CANONICAL_TRANSFORM_ORDER）。
                if (!useIndependentProperties) {
                    if (this.threeDLayer) {
                        if (!Utils.isInArray(PropertyName.XRotation, transformPropertyNames) && this.startRotate[0] != 0) {
                            transform += " rotateX(".concat(Utils.round(-this.startRotate[0], 1), "deg)");
                        }
                        if (!Utils.isInArray(PropertyName.YRotation, transformPropertyNames) && this.startRotate[1] != 0) {
                            transform += " rotateY(".concat(Utils.round(-this.startRotate[1], 1), "deg)");
                        }
                        if (!Utils.isInArray(PropertyName.ZRotation, transformPropertyNames) && this.startRotate[2] != 0) {
                            transform += " rotateZ(".concat(Utils.round(this.startRotate[2], 1), "deg)");
                        }
                    }
                    else {
                        if (!Utils.isInArray(PropertyName.ZRotation, transformPropertyNames) && this.startRotate[0] != 0) {
                            transform += " rotate(".concat(Utils.round(this.startRotate[0], 1), "deg)");
                        }
                    }
                }
                if (shouldAddScale) {
                    if (useIndependentProperties) {
                         if (this.threeDLayer) {
                             transform += "scale: ".concat(Utils.round(this.sizeMultiple, 4), " ").concat(Utils.round(this.sizeMultiple, 4), " ").concat(Utils.round(this.sizeMultiple, 4), ";");
                         } else {
                             transform += "scale: ".concat(Utils.round(this.sizeMultiple, 4), " ").concat(Utils.round(this.sizeMultiple, 4), ";");
                         }
                    } else {
                        if (this.threeDLayer) {
                            transform += " scale3d(".concat(Utils.round(this.sizeMultiple, 4), ", ").concat(Utils.round(this.sizeMultiple, 4), ", ").concat(Utils.round(this.sizeMultiple, 4), ")");
                        }
                        else {
                            transform += " scale(".concat(Utils.round(this.sizeMultiple, 4), ", ").concat(Utils.round(this.sizeMultiple, 4), ")");
                        }
                    }
                }
                // 修复：当Scale不在当前动画组中（非动画属性），但图层有非默认的静态缩放值时，
                // 需要在shorthand transform的关键帧中补充scale，否则动画会覆盖静态CSS中的scale
                if (!shouldAddScale && !useIndependentProperties) {
                    var _scaleInGroup = false;
                    for (var _j = 0; _j < transformPropertyNames.length; _j++) {
                        if (transformPropertyNames[_j] == PropertyName.Scale) {
                            _scaleInGroup = true;
                            break;
                        }
                    }
                    if (!_scaleInGroup && (this.startScale[0] != 1 || this.startScale[1] != 1)) {
                        if (this.threeDLayer) {
                            transform += " scale3d(".concat(Utils.round(this.startScale[0], 4), ", ").concat(Utils.round(this.startScale[1], 4), ", ").concat(Utils.round(this.startScale[2], 4), ")");
                        } else {
                            transform += " scale(".concat(Utils.round(this.startScale[0], 4), ", ").concat(Utils.round(this.startScale[1], 4), ")");
                        }
                    }
                }
                if (!useIndependentProperties) transform += ';';
            }
            if (opacityPropertyName) {
                var value = this.frameData.getValueAtTimeAfterCorrect(opacityPropertyName, currentTime);
                opacity = "opacity:".concat(value[0], ";");
            }
            if (bezierValue && percent < 100) {
                bezier = 'animation-timing-function: cubic-bezier(' + bezierValue.join(', ') + ');';
            }
            return {
                time: currentTime,
                percent: percent,
                transform: transform,
                opacity: opacity,
                bezier: bezier
            };
        };
        WebCssLayerObj.prototype.getCssAnimationSingleFrameStringFromCode = function (simpleFrameCode) {
            var cssCode = "\t".concat(simpleFrameCode.percent, "% {");
            if (simpleFrameCode.transform) {
                cssCode += '\n\t\t' + simpleFrameCode.transform;
            }
            if (simpleFrameCode.opacity) {
                cssCode += '\n\t\t' + simpleFrameCode.opacity;
            }
            if (simpleFrameCode.bezier) {
                cssCode += '\n\t\t' + simpleFrameCode.bezier;
            }
            cssCode += '\n\t}\n';
            return cssCode;
        };
        WebCssLayerObj.prototype.getCssAnimationSingleFrameString = function (currentTime, transformPropertyNames, opacityPropertyName, bezierValue, useIndependentProperties) {
            if (bezierValue === void 0) { bezierValue = undefined; }
            if (useIndependentProperties === void 0) { useIndependentProperties = false; }
            var code = this.getCssAnimationSingleFrameCode(currentTime, transformPropertyNames, opacityPropertyName, bezierValue, useIndependentProperties);
            return this.getCssAnimationSingleFrameStringFromCode(code);
        };
            WebCssLayerObj.prototype.insertFirstOpacitySimpleFrameCode = function (codeList) {
                var opacityValue = this.frameData.getValueAtTimeAfterCorrect(PropertyName.Opacity, this.startTime);
                if (this.isLoopAnim) {
                    if (codeList.length > 0) {
                        var firstCode = codeList[0];
                        firstCode.opacity = "opacity:".concat(opacityValue[0], ";");
                        if (this.startTime > this.workAreaStart) {
                            codeList.splice(0, 0, {
                                percent: 0,
                                opacity: 'opacity:0;'
                            });
                            codeList.splice(1, 0, {
                                percent: firstCode.percent - 0.01,
                                transform: firstCode.transform,
                                opacity: 'opacity:0;'
                            });
                        }
                    }
                    else {
                        if (this.startTime > this.workAreaStart) {
                            codeList.push({
                                percent: 0,
                                opacity: 'opacity:0;'
                            });
                            var percent = this.getCssAnimPercentOfTime(this.startTime);
                            codeList.push({
                                percent: percent - 0.01,
                                opacity: 'opacity:0;'
                            });
                            codeList.push({
                                percent: percent,
                                opacity: "opacity:".concat(opacityValue[0], ";")
                            });
                        }
                        else {
                            codeList.push({
                                percent: 0,
                                opacity: "opacity:".concat(opacityValue[0], ";")
                            });
                        }
                    }
                }
                else {
                    if (codeList.length == 0) {
                        codeList.push({ percent: 0 });
                    }
                    var firstCode = codeList[0];
                    firstCode.opacity = "opacity:".concat(opacityValue[0], ";");

                    if (this.startTime > this.workAreaStart + 0.01) {
                        var opacityNum = parseFloat(opacityValue[0]);
                        // 如果起始透明度>0，需要插入0%的隐藏帧
                        if (!isNaN(opacityNum) && opacityNum > 0) {
                            firstCode.percent = 0.01;
                            var cloneCode = {
                                percent: 0,
                                transform: firstCode.transform,
                                opacity: 'opacity:0;'
                            };
                            codeList.splice(0, 0, cloneCode);
                        }
                    }
                }
            };
            WebCssLayerObj.prototype.insertLastOpacitySimpleFrameCode = function (codeList) {
                var opacityValue = this.frameData.getValueAtTimeAfterCorrect(PropertyName.Opacity, this.endTime);
                var lastCode = codeList[codeList.length - 1];
                if (this.isLoopAnim) {
                    var percent = this.getCssAnimPercentOfTime(this.endTime);
                    if (lastCode.percent == percent) {
                        lastCode.opacity = "opacity:".concat(opacityValue[0], ";");
                        if (lastCode.percent < 100) {
                            lastCode.percent = percent - 0.01;
                            codeList.push({
                                percent: percent,
                                opacity: 'opacity:0;'
                            });
                            codeList.push({
                                percent: 100,
                                opacity: 'opacity:0;'
                            });
                        }
                    }
                    else {
                        if (percent < 100) {
                            codeList.push({
                                percent: percent - 0.01,
                                transform: lastCode.transform,
                                opacity: "opacity:".concat(opacityValue[0], ";")
                            });
                            codeList.push({
                                percent: percent,
                                opacity: 'opacity:0;'
                            });
                            codeList.push({
                                percent: 100,
                                opacity: 'opacity:0;'
                            });
                        }
                        else {
                            codeList.push({
                                percent: 100,
                                transform: lastCode.transform,
                                opacity: "opacity:".concat(opacityValue[0], ";")
                            });
                        }
                    }
                }
                else {
                    if (lastCode.percent < 100) {
                        codeList.push({ percent: 100 });
                        lastCode = codeList[codeList.length - 1];
                    }
                    lastCode.opacity = "opacity:".concat(opacityValue[0], ";");

                    // 如果结束时间早于工作区结束时间，且结束时透明度>0，需要插入结束后的隐藏帧
                    if (this.endTime < this.workAreaEnd - 0.01) {
                        var opacityNum = parseFloat(opacityValue[0]);
                        if (!isNaN(opacityNum) && opacityNum > 0) {
                            lastCode.percent = 99.99;
                            var cloneCode = {
                                percent: 100,
                                transform: lastCode.transform,
                                opacity: 'opacity:0;'
                            };
                            codeList.push(cloneCode);
                        }
                    }
                }
            };
        WebCssLayerObj.prototype.getCorrectTransformPropertyNames = function (transformPropertyNames) {
            if (transformPropertyNames.length > 0) {
                var bezierInfos = this.transformBezierFrameInfos;
                if (this.threeDLayer) {
                    if (this.realPosition && this.realPosition.length > 2 &&
                        (this.realPosition[2] - this.origin[2]) != 0 &&
                        !Utils.isInArray(PropertyName.Position, transformPropertyNames) &&
                        !(bezierInfos && bezierInfos[PropertyName.Position])) {
                        // 三维图层存在静态 Z 深度（position.z−anchor.z）时，动画关键帧里的 transform 简写会覆盖基础样式中的 translateZ，
                        // 因此需要把 Position 也纳入关键帧输出（Z 分量按绝对深度输出），保证 Z 轴位置在动画过程中不丢失。
                        transformPropertyNames.push(PropertyName.Position);
                    }
                    if (this.startRotate[0] != 0 &&
                        !Utils.isInArray(PropertyName.XRotation, transformPropertyNames) &&
                        !(bezierInfos && bezierInfos[PropertyName.XRotation])) {
                        transformPropertyNames.push(PropertyName.XRotation);
                    }
                    if (this.startRotate[1] != 0 &&
                        !Utils.isInArray(PropertyName.YRotation, transformPropertyNames) &&
                        !(bezierInfos && bezierInfos[PropertyName.YRotation])) {
                        transformPropertyNames.push(PropertyName.YRotation);
                    }
                    if (this.startRotate[2] != 0 &&
                        !Utils.isInArray(PropertyName.ZRotation, transformPropertyNames) &&
                        !(bezierInfos && bezierInfos[PropertyName.ZRotation])) {
                        transformPropertyNames.push(PropertyName.ZRotation);
                    }
                }
                else {
                    if (this.startRotate[0] != 0 &&
                        !Utils.isInArray(PropertyName.ZRotation, transformPropertyNames) &&
                        !(bezierInfos && bezierInfos[PropertyName.ZRotation])) {
                        transformPropertyNames.push(PropertyName.ZRotation);
                    }
                }
                if ((this.startScale[0] != 1 || this.startScale[1] != 1) &&
                    !Utils.isInArray(PropertyName.Scale, transformPropertyNames) &&
                    !(bezierInfos && bezierInfos[PropertyName.Scale])) {
                    transformPropertyNames.push(PropertyName.Scale);
                }
            }
        };
        WebCssLayerObj.prototype.needToAddFirstAndLastCSSAnimFrame = function () {
            if (this.isProxy) {
                return false; // 代理节点不输出 opacity 动画
            }
            if (this.isLoopAnim) {
                return this.startTime > this.workAreaStart || this.endTime < this.workAreaEnd;
            }
            else {
                return ((this.startTime > this.workAreaStart && this.frameData.getOpacityAtTime(this.startTime) > 0) ||
                    (this.endTime < this.workAreaEnd && this.frameData.getOpacityAtTime(this.endTime) > 0));
            }
        };
        WebCssLayerObj.prototype.getCanvasAnim = function () {
            if (this.backgroundSource && !('saveImageType' in this.backgroundSource)) {
                var imgName = this.backgroundSource.spriteName;
                if (this.backgroundSource.eachSpriteNum.length > 1) {
                    return '该方式不支持间隔帧的动画';
                }
                else {
                    return "\nconst anim_".concat(imgName, " = Frame.create({\n    $ele: '#canvas2', // canvas\u5143\u7D20/\u8981\u653E\u7F6Ecanvas\u7684\u7236\u5143\u7D20\u5BB9\u5668\n    images: require('./imgs/").concat(imgName, ".png'),\n    width: ").concat(Math.round(this.imageWidth), ",\n    height: ").concat(Math.round(this.imageHeight), ",\n    gap: ").concat(this.backgroundSource.frameDuration * 1000, ", // \u6BCF\u5E27\u95F4\u9694\u65F6\u95F4\uFF08\u5355\u4F4Dms\uFF09\n    loop: true,\n    isSprite: true,\n    frameNum: ").concat(this.backgroundSource.eachSpriteNum[0], ", // \u5E27\u6570\uFF0CisSprite\u4E3Atrue\u65F6\u6709\u6548\u4E14\u5FC5\u4F20\n    framesPerLine: ").concat(this.backgroundSource.column, " // \u96EA\u78A7\u56FE\u4E2D\u6BCF\u884C\u7684\u5E27\u6570\uFF0CisSprite\u4E3Atrue\u65F6\u6709\u6548\n})\n// \u65B9\u6CD5\u8C03\u7528\nanim_").concat(imgName, ".start()// \u5F00\u59CB\u52A8\u753B\nanim_").concat(imgName, ".pause()// \u6682\u505C\u52A8\u753B\nanim_").concat(imgName, ".resume()// \u7EE7\u7EED\u64AD\u653E\n\n\n");
                }
            }
            else {
                return '';
            }
        };
        return WebCssLayerObj;
    }(AEObject.WebLayerObj));
    AEObject.WebCssLayerObj = WebCssLayerObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var PropertyName = Types.PropertyName;
    var WebEachFrameLayerObj = (function (_super) {
        __extends(WebEachFrameLayerObj, _super);
        function WebEachFrameLayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration, isEnterAnim, isLoopAnim, isTrackMatte, unit) {
            var _this = _super.call(this, selectedLayer, workAreaStart, workAreaEnd, frameDuration, isEnterAnim, isLoopAnim, isTrackMatte, unit) || this;
            _this.keyPropertyNames = [];
            return _this;
        }
        WebEachFrameLayerObj.prototype.correctStartAndEndTime = function () {
            if (this.frameData.getOpacityAtTime(this.startTime) == 0) {
                while (this.frameData.getOpacityAtTime(this.startTime + this.frameDuration) == 0) {
                    this.startTime += this.frameDuration;
                }
            }
            if (this.frameData.getOpacityAtTime(this.endTime) == 0) {
                while (this.frameData.getOpacityAtTime(this.endTime - this.frameDuration) == 0) {
                    this.endTime -= this.frameDuration;
                }
            }
            this.duration = this.endTime - this.startTime;
        };
        WebEachFrameLayerObj.prototype.getCSSPropertyAnimCode = function () {
            if (this.keyPropertyNames.length == 0 && !this.needToAddFirstAndLastCSSAnimFrame())
                return '';
            var codeList = [];
            if (this.keyPropertyNames.length > 0) {
                var transformPropertyNames = [];
                var opacityPropertyName = undefined;
                for (var _i = 0, _a = this.keyPropertyNames; _i < _a.length; _i++) {
                    var keyPropertyName = _a[_i];
                    if (keyPropertyName == PropertyName.Opacity) {
                        opacityPropertyName = PropertyName.Opacity;
                    }
                    else {
                        transformPropertyNames.push(keyPropertyName);
                    }
                }
                this.getCorrectTransformPropertyNames(transformPropertyNames);
                var currentTime = this.startTime;
                while (currentTime <= this.endTime) {
                    var code = this.getCssAnimationSingleFrameCode(currentTime, transformPropertyNames, opacityPropertyName);
                    if (codeList.length >= 2 &&
                        this.isValueSameSimpleFrameCode(codeList[codeList.length - 1], code) &&
                        this.isValueSameSimpleFrameCode(codeList[codeList.length - 1], codeList[codeList.length - 2])) {
                        codeList[codeList.length - 1].percent = code.percent;
                    }
                    else {
                        codeList.push(code);
                    }
                    if (this.endTime - currentTime < 0.01) {
                        break;
                    }
                    else {
                        currentTime += this.frameDuration;
                        if (this.endTime - currentTime < 0.01) {
                            currentTime = this.endTime;
                        }
                    }
                }
            }
            if (this.needToAddFirstAndLastCSSAnimFrame()) {
                this.insertFirstOpacitySimpleFrameCode(codeList);
                this.insertLastOpacitySimpleFrameCode(codeList);
            }
            if (codeList.length == 0)
                return '';
            var cssCode = "@keyframes ".concat(this.getNodeName(), "_anim {\n");
            for (var i = 0; i < codeList.length; i++) {
                cssCode += this.getCssAnimationSingleFrameStringFromCode(codeList[i]);
            }
            cssCode += '}\n';
            return cssCode;
        };
        WebEachFrameLayerObj.prototype.getPropertyAnimCommand = function () {
            this.keyPropertyNames = this.frameData.getKeyPropertyName(this.startTime, this.endTime);
            if (this.keyPropertyNames.length == 0 && !this.needToAddFirstAndLastCSSAnimFrame())
                return '';
            if (this.isLoopAnim) {
                return "".concat(this.getNodeName(), "_anim ").concat(Utils.round(this.workAreaEnd - this.workAreaStart, 3), "s linear infinite");
            }
            else {
                return "".concat(this.getNodeName(), "_anim ").concat(Utils.round(this.duration, 3), "s ").concat(Utils.round(this.startTime - this.workAreaStart, 3), "s linear both");
            }
        };
        WebEachFrameLayerObj.prototype.isValueSameSimpleFrameCode = function (code1, code2) {
            return code1.opacity == code2.opacity && code1.transform == code2.transform && code1.bezier == code2.bezier;
        };
        return WebEachFrameLayerObj;
    }(AEObject.WebCssLayerObj));
    AEObject.WebEachFrameLayerObj = WebEachFrameLayerObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var PropertyName = Types.PropertyName;
    var WebJsLayerObj = (function (_super) {
        __extends(WebJsLayerObj, _super);
        function WebJsLayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration, isEnterAnim, isLoopAnim, isTrackMatte, unit) {
            var _this = _super.call(this, selectedLayer, workAreaStart, workAreaEnd, frameDuration, isEnterAnim, isLoopAnim, isTrackMatte, unit) || this;
            // Bug24：JS 动画关键帧首帧晚于图层起点（startTime）时（动画延迟开始，如关键帧 0.4s 而图层 0s 起），
            // 静态样式显示的是动画末态位置（realPosition），与 AE 里"动画前显示首帧值"不一致 → 第一帧异常出现。
            // 修复：动画前静态 opacity:0 隐藏（首帧在画布外时与 AE 视觉一致），动画首帧处补 opacity 瞬间显示。
            _this.animStartsLate = false;
            _this.animFirstFrameTime = null;
            try {
                var kfAll = _this.frameData.getKeyPropertyFrameValues(_this.startTime, _this.endTime);
                var firstT = null;
                for (var k in kfAll) {
                    var arr = kfAll[k];
                    if (arr && arr.length > 0) {
                        if (firstT == null || arr[0].time < firstT) {
                            firstT = arr[0].time;
                        }
                    }
                }
                _this.animFirstFrameTime = firstT;
                _this.animStartsLate = firstT != null && firstT > _this.startTime + 0.01;
            }
            catch (e2) { }
            return _this;
        }
        WebJsLayerObj.prototype.getCSSPropertyAnimCode = function () {
            return '';
        };
        WebJsLayerObj.prototype.getPropertyAnimCommand = function () {
            return '';
        };
        WebJsLayerObj.prototype.getJSPropertyAnimCode = function () {
            var jsCode = '';
            if (this.realScale[0] < 0 || this.realScale[1] < 0) {
                var transformString = '';
                if (this.realRotate[0] != 0) {
                    transformString += 'rotate(' + this.realRotate[0] + 'deg) ';
                }
                transformString += "scale(".concat(Utils.round(Math.abs(this.realScale[0]), 4), ", ").concat(Utils.round(Math.abs(this.realScale[1]), 4), ")");
                jsCode += "\tdocument.getElementById(\"".concat(this.getNodeName(), "\").style.transform = \"").concat(transformString, "\";\n");
                jsCode += "\tmyTimeline.add(TweenLite.to(\"#".concat(this.getNodeName(), "\", 0, { scaleX: ").concat(Utils.round(this.realScale[0], 4), ", scaleY: ").concat(Utils.round(this.realScale[1], 4), "}));\n");
            }
            // 与 CSS 的 needToAddFirstAndLastCSSAnimFrame 条件一致（Bug15）：循环动画时只要首帧超出工作区就补帧（不检查透明度），非循环保持 opacity>0 才补。
            // 0.01 容差与 CSS 的 insertFirstOpacitySimpleFrameCode / insertLastOpacitySimpleFrameCode 一致（Bug16）：
            // correctStartAndEndTime 会把 endTime 四舍五入到 6 位小数（如 3.083333），比 workAreaEnd 小 1e-7，无容差时误补 opacity:0 → 图层在工作区最后一刻消失。
            if ((this.isLoopAnim && this.startTime > this.workAreaStart + 0.01) ||
                (!this.isLoopAnim && this.startTime > this.workAreaStart + 0.01 && this.frameData.getOpacityAtTime(this.startTime) > 0)) {
                var opacity = this.frameData.getValueAtTimeAfterCorrect(PropertyName.Opacity, this.startTime);
                // 时间输出统一减 workAreaStart（Bug18）：子合成递归会把 workAreaStart 前移为负值，tween 位置必须换算回导出时间线（根图层 workAreaStart=0 零回归）。
                jsCode += "\tmyTimeline.add(TweenLite.to(\"#".concat(this.getNodeName(), "\", 0.001, { opacity: ").concat(opacity, "}), ").concat(Utils.round(this.startTime - this.workAreaStart, 3), ");\n");
            }
            // Bug24：动画延迟开始（关键帧首帧 > startTime，如关键帧 0.4s 而图层 0s 起）时，静态样式是动画末态位置（realPosition），
            // 与 AE"动画前显示首帧值"不一致 → 第一帧异常出现。getCssItemCode 已对这类图层输出静态 opacity:0（动画前隐藏），
            // 这里在动画首帧处补 opacity（0.001s 瞬间显示），保证动画开始即正确可见。
            if (this.animStartsLate && this.animFirstFrameTime != null) {
                var firstFrameOpacity = this.frameData.getValueAtTimeAfterCorrect(PropertyName.Opacity, this.animFirstFrameTime);
                if (firstFrameOpacity > 0) {
                    jsCode += "\tmyTimeline.add(TweenLite.to(\"#".concat(this.getNodeName(), "\", 0.001, { opacity: ").concat(firstFrameOpacity, "}), ").concat(Utils.round(this.animFirstFrameTime - this.workAreaStart, 3), ");\n");
                }
            }
            var keyPropertyFrameValues = this.frameData.getKeyPropertyFrameValues(this.startTime, this.endTime);
            this.frameData.correctKeyPropertyFrameValues(keyPropertyFrameValues, this.startTime, this.endTime);
            for (var key in keyPropertyFrameValues) {
                var property = keyPropertyFrameValues[key];
                for (var j = 1; j < property.length; j++) {
                    var preFrameValues = property[j - 1];
                    var frameValues = property[j];
                    if (Utils.isArraySame(frameValues.value, preFrameValues.value) && Utils.isLinearEase(preFrameValues.bezier))
                        continue;
                    jsCode += "\tmyTimeline.add(TweenLite.to(\"#".concat(this.getNodeName(), "\", ");
                    jsCode += Utils.round(preFrameValues.duration, 3);
                    jsCode += ', { ';
                    if (key == PropertyName.Position) {
                        if (this.unit == Unit.REM) {
                            jsCode += "".concat(this.getEaseString(preFrameValues.bezier), ", x: (").concat(frameValues.value[0] - this.realPosition[0], " * remToPx), y: (").concat(frameValues.value[1] - this.realPosition[1], " * remToPx), startAt:{ x: (").concat(preFrameValues.value[0] - this.realPosition[0], " * remToPx), y: (").concat(preFrameValues.value[1] - this.realPosition[1], " * remToPx)");
                        }
                        else {
                            jsCode += "".concat(this.getEaseString(preFrameValues.bezier), ", x: ").concat(frameValues.value[0] - this.realPosition[0], ", y: ").concat(frameValues.value[1] - this.realPosition[1], ", startAt:{ x: ").concat(preFrameValues.value[0] - this.realPosition[0], ", y: ").concat(preFrameValues.value[1] - this.realPosition[1]);
                        }
                    }
                    else if (key == PropertyName.ZRotation) {
                        jsCode += "".concat(this.getEaseString(preFrameValues.bezier), ", rotation: ").concat(frameValues.value[0], ", startAt:{ rotation: ").concat(preFrameValues.value[0]);
                    }
                    else if (key == PropertyName.Scale) {
                        jsCode += "".concat(this.getEaseString(preFrameValues.bezier), ", scaleX: ").concat(frameValues.value[0], ", scaleY: ").concat(frameValues.value[1], ", startAt:{ scaleX: ").concat(preFrameValues.value[0], ", scaleY: ").concat(preFrameValues.value[1]);
                    }
                    else if (key == PropertyName.Opacity) {
                        jsCode += "".concat(this.getEaseString(preFrameValues.bezier), ", opacity: ").concat(frameValues.value[0], ", startAt:{ opacity: ").concat(preFrameValues.value[0]);
                    }
                    jsCode += "}}), ".concat(Utils.round(preFrameValues.time - this.workAreaStart, 3), ");\n");
                }
            }
            if ((this.isLoopAnim && this.endTime < this.workAreaEnd - 0.01) ||
                (!this.isLoopAnim && this.endTime < this.workAreaEnd - 0.01 && this.frameData.getOpacityAtTime(this.endTime) > 0)) {
                jsCode += "\tmyTimeline.add(TweenLite.to(\"#".concat(this.getNodeName(), "\", 0.001, { opacity: 0}), ").concat(Utils.round(this.endTime - this.workAreaStart, 3), ");\n");
            }
            // 高斯模糊动画（Bug17，实测修正）：TweenMax 1.x 下 this.target 在 onUpdate 中可用但 startAt 不写自定义属性到 target
            // （this.target._blurVal=undefined → "blur(undefinedpx)" 无效），CSSPlugin 对 filter 字符串也不做数值插值（直接设终值）。
            // 唯一可靠方式 = tween 普通对象 + onUpdate 闭包（对象引用捕获，TweenLite 核心功能）：每层声明 var _blurVal_<nodeName> = { v: 首帧值 }，
            // 每段关键帧 tween 该对象的 v 属性，onUpdate 里 document.getElementById(...).style.filter = "blur(" + 对象.v + "px)"。
            // 数值换算：AE 模糊度 ÷2（与基础样式一致，见 getCssItemCode 注释）。
            if (this.blurInfo && this.blurInfo.isAnim) {
                var blurKeyframes = this.blurInfo.keyframes;
                var blurVarName = "_blurVal_".concat(this.getNodeName());
                jsCode += "\tvar ".concat(blurVarName, " = { v: ").concat(Utils.round(blurKeyframes[0].value * 0.5 * this.sizeMultiple, 3), " };\n");
                var blurNodeId = "\"".concat(this.getNodeName(), "\"");
                for (var bj = 1; bj < blurKeyframes.length; bj++) {
                    var blurPrev = blurKeyframes[bj - 1];
                    var blurCur = blurKeyframes[bj];
                    jsCode += "\tmyTimeline.add(TweenLite.to(".concat(blurVarName, ", ").concat(Utils.round(blurCur.time - blurPrev.time, 3), ", { ease: Power0.easeInOut, v: ").concat(Utils.round(blurCur.value * 0.5 * this.sizeMultiple, 3), ", onUpdate: function() { document.getElementById(").concat(blurNodeId, ").style.filter = \"blur(\" + ").concat(blurVarName, ".v + \"px)\"; } }), ").concat(Utils.round(blurPrev.time - this.workAreaStart, 3), ");\n");
                }
            }
            return jsCode;
        };
        WebJsLayerObj.prototype.getEaseString = function (bezier) {
            if (Utils.isLinearEase(bezier)) {
                return 'ease: Power0.easeInOut';
            }
            else {
                return "ease: CustomEase.create(\"custom\", \"M0,0 C".concat(bezier[0], ",").concat(bezier[1], " ").concat(bezier[2], ",").concat(bezier[3], " 1,1\")");
            }
        };
        return WebJsLayerObj;
    }(AEObject.WebCssLayerObj));
    AEObject.WebJsLayerObj = WebJsLayerObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var HtmlTemplate = (function () {
        function HtmlTemplate(unit, onlyCSS) {
            this.unit = unit;
            this.onlyCSS = onlyCSS;
        }
        HtmlTemplate.prototype.getDemoHtmlString = function (pageWidth, pageHeight, animHtml, hasJs, customName, sizeMultiple) {
            var remMeta = '';
            if (this.unit == Unit.REM) {
                remMeta = "\n    <meta name=\"viewport\" content=\"width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=0\">\n    <meta name=\"format-detection\" content=\"telephone=no\">\n    <meta name=\"wap-font-scale\" content=\"no\">";
            }
            var jsScript = '';
            if (!this.onlyCSS) {
                jsScript = "\n    <script type=\"text/javascript\" src=\"https://nie.res.netease.com/comm/js/nie/ref/customease.min.js\"></script>\n    <script type=\"text/javascript\" src=\"https://nie.res.netease.com/comm/js/nie/ref/tweenmax.js\"></script>";
            }
            if (hasJs) {
                jsScript += "\n    <script type=\"text/javascript\" src=\"./".concat(customName, ".js\"></script>");
            }
            // AE 无 camera 层时用默认相机（50mm 镜头 / 35mm 全幅，film 宽 36mm）。CSS 的 perspective 必须等于
            // 该相机的等效视距(像素) = 合成宽 * focal / film，否则 z!=0 的图层透视强度与 AE 不符
            // （引擎曾写死 perspective = 合成宽，水平 FOV 约 53°，比 AE 默认约 39.6° 广角得多，导致有深度的层投影偏大/偏移）。
            // 注意：z=0 的图层投影与 perspective 无关，故此改动不影响任何平面/2D 导出。若 AE 工程里实际改了默认 Film Size，
            // 按下式调整 36 这个值即可（perspective_px = 合成宽 * 50 / FilmSize_mm）。
            var AE_PERSP_PX = pageWidth * (50 / 36);
            var platform = '';
            if (this.unit === Unit.PX) {
                platform = 'PC';
            }
            else if (this.unit === Unit.REM) {
                platform = '移动';
            }
            else {
                platform = '小程序';
            }
            var htmlCode = "<!DOCTYPE html>\n<html>\n<head>\n    <meta charset=\"utf-8\">\n    <title>\u52A8\u753B\u6F14\u793A</title>".concat(remMeta, "\n    <link rel=\"stylesheet\" href=\"").concat(customName, ".css\">\n    <style>\n        * {\n            -webkit-tap-highlight-color: transparent;\n            -webkit-font-smoothing: antialiased;\n            -moz-osx-font-smoothing: grayscale;\n            -webkit-focus-ring-color: rgba(0, 0, 0, 0);\n            /* box-sizing: border-box; */\n            font-size: 24").concat(this.unit == Unit.RPX ? 'rpx' : 'px', ";\n        }\n\n        html {\n            -ms-text-size-adjust: 100%;\n            -webkit-text-size-adjust: 100%;\n        }\n\n        body {\n            padding: 0;\n            margin: 0;\n        }\n\n        div {\n            padding: 0;\n            margin: 0;\n            text-align: center;\n        }\n\n        #border {\n            border-style: dotted;\n            width: ").concat(Utils.getValueWithUnit(pageWidth * sizeMultiple, 0, this.unit), ";\n            height: ").concat(Utils.getValueWithUnit(pageHeight * sizeMultiple, 0, this.unit), ";\n            perspective: ").concat(Utils.getValueWithUnit(AE_PERSP_PX, 2, this.unit), ";\n            overflow: hidden;\n        }\n\n        #floatButton {\n            position: fixed;\n            bottom: 0;\n            right: 0;\n            width: ").concat(this.unit == Unit.REM ? '1' : '40').concat(Utils.getUnitString(this.unit), ";\n        }\n\n        .changeBG {\n            border-radius: ").concat(this.unit == Unit.REM ? '0.1' : '4').concat(Utils.getUnitString(this.unit), ";\n            display: inline-block;\n            cursor: pointer;\n            width: ").concat(this.unit == Unit.REM ? '1' : '40').concat(Utils.getUnitString(this.unit), ";\n            height: ").concat(this.unit == Unit.REM ? '0.6' : '30').concat(Utils.getUnitString(this.unit), ";\n        }\n\n        #BGblack {\n            background: linear-gradient(rgb(10, 10, 10) 5%, rgb(100, 100, 100) 100%) rgb(237, 237, 237);\n        }\n\n        #BGwhite {\n            background: linear-gradient(rgb(255, 255, 255) 5%, rgb(223, 223, 223) 100%) rgb(237, 237, 237);\n        }\n\n        #BGtransparent {\n            box-shadow: rgb(150, 150, 150) 0 0 ").concat(Utils.getValueWithUnit(10, 0, this.unit), " ").concat(Utils.getValueWithUnit(3, 0, this.unit), " inset;\n        }\n    </style>").concat(jsScript, "\n</head>\n\n<body onload=\"onload()\">\n    <!-- \u8BE5\u8282\u70B9\u53EA\u662F\u4E3A\u4E86\u672C\u5730\u9884\u89C8\uFF0C\u5F00\u53D1\u8BF7\u52FF\u4F7F\u7528\u3002 -->\n    <div id=\"hide-div-load-mask-img\"></div>\n    <div id=\"border\">").concat(animHtml, "\n    </div>\n    <div id=\"floatButton\">\n        <div style=\"background-color: white; margin-bottom: 4px;\">").concat(platform, "</div>\n        <button class=\"changeBG\" id=\"BGblack\" onclick=\"changeStyle(this)\"></button>\n        <button class=\"changeBG\" id=\"BGwhite\" onclick=\"changeStyle(this)\"></button>\n        <button class=\"changeBG\" id=\"BGtransparent\" onclick=\"changeStyle(this)\"></button>\n    </div>\n    <script>").concat(this.getResetFontSizeScript(pageWidth), "\n        var originBorderNode = null;\n        function onload() {\n            originBorderNode = document.getElementById(\"border\").cloneNode(true);\n            transparentBG();\n            ").concat(hasJs ? 'setAnimation();' : '', "\n            ").concat(this.getDemoPostData(customName), "\n        }\n        function onPostStatisticsData(pageInfo) {\n            let page_data = {\n                'uuid': '642a3a759648a3569af124b4',\n                'mail': 'hzzhangzhm@corp.netease.com',\n                'page': pageInfo,\n            };\n            let url = 'http://qa.leihuo.netease.com:9714/api/web_count/page/add'\n            let httpRequest = new XMLHttpRequest();\n            httpRequest.open('POST', url, true);\n            httpRequest.setRequestHeader('Content-type', 'application/json');\n            httpRequest.send(JSON.stringify(page_data));\n            httpRequest.onreadystatechange = function () {\n                if (httpRequest.readyState == 4 && httpRequest.status == 200) {\n                    console.log(httpRequest.responseText);\n                }\n            };\n        }\n        function changeStyle(btn) {\n            if (btn.id == \"BGblack\") {\n                document.body.style.backgroundImage = \"none\";\n                document.body.style.backgroundColor = \"#000000\";\n            } else if (btn.id == \"BGwhite\") {\n                document.body.style.backgroundImage = \"none\";\n                document.body.style.backgroundColor = \"#FFFFFF\";\n            } else if (btn.id == \"BGtransparent\") {\n                transparentBG();\n            }\n            var borderNode = document.getElementById(\"border\");\n            var newone = originBorderNode.cloneNode(true);\n            borderNode.parentNode.replaceChild(newone, borderNode);\n            ").concat(hasJs ? 'setAnimation();' : '', "\n        }\n        function transparentBG() {\n            var imgcode = 'iVBORw0KGgoAAAANSUhEUgAAAA8AAAAPAQMAAAABGAcJAAAABlBMVEXMzMz////TjRV2AAAAEElEQVQI12P4x4AdMf7DRABP5Q7qGwTjpwAAAABJRU5ErkJggg==';\n            var img = \"url('data:img/jpg;base64,\" + imgcode + \"')\";\n            document.body.style.backgroundColor = \"transparent\";\n            document.body.style.backgroundImage = img;\n            document.getElementById('BGtransparent').style.backgroundColor = \"transparent\";\n            document.getElementById('BGtransparent').style.backgroundImage = img;\n        }\n    </script>\n</body>\n\n</html>");
            if (this.unit == Unit.RPX) {
                // Bug23：rpx 预览换算——html 内联样式（#border 尺寸/perspective/按钮尺寸等）整体 rpx→px（与外部 css 的 previewCss 同步；
                // 浏览器解析时无效的 rpx 声明会被直接丢弃，运行时无法换算，必须在生成时替换）。
                htmlCode = htmlCode.replace(/rpx/g, 'px');
            }
            return htmlCode;
        };
        HtmlTemplate.prototype.getVueString = function (animDivString, jsString, cssString, hasJs) {
            var jsStrings = jsString.split('\n');
            if (jsStrings.length > 1) {
                for (var i = 0; i < jsStrings.length; i++) {
                    if (jsStrings[i].indexOf('function ') == 0) {
                        jsStrings[i] = jsStrings[i].substr('function '.length);
                    }
                }
                jsString = jsStrings.join('\n');
            }
            return "<template>\n    <div>\n\n\n".concat(animDivString, "\n\n\n    </div>\n</template>\n\n<script>\nexport default {\n      mounted(){\n        ").concat(hasJs ? 'this.setAnimation()' : '', "\n      },\n      methods:{\n          \n          \n").concat(jsString, "\n      }\n    }\n</script>\n\n<style scoped>\n\n\n").concat(cssString, "\n\n</style>\n            ");
        };
        HtmlTemplate.prototype.getDemoPostData = function (customName) {
            var postDataString = "onPostStatisticsData('AETool导出Html打开次数');";
            var nameParts = customName.split('_');
            if (nameParts.length >= 3) {
                postDataString += "\n\t\t\tonPostStatisticsData('AETool_" + nameParts[0] + "');\n";
                postDataString += "\t\t\tonPostStatisticsData('AETool_" + nameParts[1] + "');";
            }
            return postDataString;
        };
        HtmlTemplate.prototype.getResetFontSizeScript = function (pageWidth) {
            var jsCode = '';
            if (this.unit == Unit.REM) {
                jsCode += "\n        function resetFontSize(designWidth) {\n            var _w = window.innerWidth || document.documentElement.clientWidth || document.body.clientWidth || window.screen.width\n            document.getElementsByTagName('html')[0].style.fontSize = Math.min(_w / designWidth, 1) * 625 + '%';\n        }\n        resetFontSize(".concat(pageWidth, ");\n");
            }
            return jsCode;
        };
        return HtmlTemplate;
    }());
    AEObject.HtmlTemplate = HtmlTemplate;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var Unit = Types.Unit;
    var BACKGROUND_COLOR = 'red';
    // 批量导出跨实例共享的 nodeName 命名空间（审查修复）：HTML 批量导出所有合成共用 imgs 目录，
    // 若每个实例从 0 重计 idNumber，两个合成的同名图层会生成相同文件名并静默互相引用错误图片。
    // 模块级共享后：单合成导出（首个实例、空表、从 0 数起）产物与旧版逐字节一致；批量导出文件名顺延不冲突。
    var globalNodeNameDir = {};
    var globalNodeIdNumber = 0;
    // 批量导出跨实例共享的已导出图片表：key = source.id + 标记（同源同标记 = 同一张图）。
    // 修复批量图片冲突时把文件名全局顺延后，同源图层跨合成也会重复导出同一张图（导出时间翻倍）；
    // 共享此表后同源图层复用 backgroundSource（图片只导一次），同名不同源仍走顺延文件名各自导出。
    var globalExportedImageLayerObj = {};
    var ExportHtmlFiles = (function (_super) {
        __extends(ExportHtmlFiles, _super);
        function ExportHtmlFiles(mainComp, onlySelectedLayers, htmlOption, unit, subFolderPath, customName) {
            var _this = _super.call(this, mainComp, subFolderPath, customName) || this;
            _this.maskImagesUrls = [];
            // 批量导出（多合成）时所有实例共享同一个 imgs 目录（exportImages 对 HTML 分支剥掉子目录）。
            // 审查发现：idNumber/nameDir 此前是实例字段，每个合成从 0 重计 → 两个合成的同名图层得到相同
            // nodeName（z_bg_000）→ 后导出的合成静默引用先导出合成的图片。改为模块级全局计数（跨实例不重计）：
            // 单合成导出首个实例从 0 数起、nameDir 为空表 → 产物与旧版逐字节一致；批量导出文件名顺延不冲突。
            _this.nameDir = globalNodeNameDir;
            _this.unit = unit;
            _this.onlyCSS = htmlOption.onlyCSS;
            _this.atlasShape = htmlOption.atlasShape;
            _this.isEnterAnim = htmlOption.isEnterAnim;
            _this.isLoopAnim = htmlOption.isLoopAnim;
            _this.sizeMultiple = htmlOption.sizeMultiple;
            _this.recordEachFrame = htmlOption.recordEachFrame;
            // 遮罩独立动画（实验开关，默认 false）：遮罩层不再作为被遮罩层的 DOM 父节点，
            // 改为给被遮罩层套一个静态包裹 div 承载 mask，遮罩层动画换算成 mask-position/mask-size/opacity 关键帧。
            // 见 参考/遮罩独立动画设计.md。未勾选时不进入任何新分支，产物与旧版逐字节一致。
            _this.matteIndependent = htmlOption.matteIndependent === true;
            // SVG 模式（方案1）：遮罩形状进 SVG <mask>，内容用 foreignObject 包原 div。
            // 勾选 SVG 模式即隐含开启遮罩独立动画（两者共用校验/父子解耦/代理链跳过/引用解析）。
            _this.matteSvgMode = htmlOption.matteSvgMode === true;
            if (_this.matteSvgMode) {
                _this.matteIndependent = true;
            }
            if (_this.matteIndependent && _this.recordEachFrame) {
                throw new Error(Utils.err(561, '遮罩独立动画（实验）暂不支持逐帧导出，请取消勾选遮罩相关复选框、或改回普通导出'));
            }
            _this.htmlTemplate = new AEObject.HtmlTemplate(_this.unit, _this.onlyCSS);
            _this.validLayerInfos = ValidLayerUtils.getHtmlSubValidLayerInfo(_this.mainComp, mainComp.frameRate, onlySelectedLayers, htmlOption.onlyCSS, _this.matteIndependent);
            // z 序修正标记（Bug14）：根数组与各子合成返回数组都带 zOrderNeedsFix，任一为 true 则整棵导出树输出 z-index。
            _this.needZIndex = _this.validLayerInfos.zOrderNeedsFix === true;
            (function collectZOrderNeeds(subs) {
                for (var i = 0; i < subs.length; i++) {
                    if (subs[i].subLayers) {
                        if (subs[i].subLayers.zOrderNeedsFix === true) {
                            _this.needZIndex = true;
                        }
                        collectZOrderNeeds(subs[i].subLayers);
                    }
                }
            })(_this.validLayerInfos);
            if (_this.validLayerInfos.length > 0) {
                _this.initLayerObjRecurve(_this.validLayerInfos, _this.compObj.workAreaStart, _this.compObj.workAreaEnd);
                if (_this.matteIndependent) {
                    _this.resolveTrackMatteLayerObjs(_this.validLayerInfos);
                }
                _this.checkLayersAndInitDataRecurve(_this.validLayerInfos, _this.sizeMultiple);
                _this.getJSCode();
                _this.getAnimDivString(_this.validLayerInfos);
                _this.getCSSCode();
            }
            return _this;
        }
        // 遮罩独立动画模式下遮罩层与被遮罩层是同级节点，而 AE 23+ 的遮罩层是下拉指定的、可以位于被遮罩层
        // **下方**（实测：被遮罩层 index 3、遮罩层 index 4）。此时 initLayerObjRecurve 的单向遍历处理到被遮罩层时
        // 遮罩层的 layerObj 还没创建，引用会是空的 → 包裹层整条不输出，而遮罩层自身 CSS 又被跳过 → 遮罩彻底消失。
        // 旧模式靠"被遮罩层必须是遮罩层的子节点"天然保证了顺序，本模式解除了父子关系，必须在所有 layerObj
        // 建好之后再统一补一遍引用。
        ExportHtmlFiles.prototype.resolveTrackMatteLayerObjs = function (validLayerInfos) {
            for (var i = 0; i < validLayerInfos.length; i++) {
                var validLayerInfo = validLayerInfos[i];
                if (validLayerInfo.layerObj && validLayerInfo.trackMatteSub && validLayerInfo.trackMatteSub.layerObj) {
                    validLayerInfo.layerObj.trackMatteLayerObj = validLayerInfo.trackMatteSub.layerObj;
                }
                if (validLayerInfo.subLayers) {
                    this.resolveTrackMatteLayerObjs(validLayerInfo.subLayers);
                }
            }
        };
        ExportHtmlFiles.prototype.initLayerObjRecurve = function (validLayerInfos, workAreaStart, workAreaEnd, frameDuration, frameRate) {
            if (frameDuration === undefined) {
                frameDuration = this.compObj.frameDuration;
                frameRate = this.compObj.frameRate;
            }
            for (var _i = 0, validLayerInfos_2 = validLayerInfos; _i < validLayerInfos_2.length; _i++) {
                var validLayerInfo = validLayerInfos_2[_i];
                var layerObj = void 0;
                if (this.recordEachFrame) {
                    layerObj = new AEObject.WebEachFrameLayerObj(validLayerInfo.layer, workAreaStart, workAreaEnd, frameDuration, this.isEnterAnim, this.isLoopAnim, validLayerInfo.isTrackMatte, this.unit);
                }
                else if (!this.onlyCSS) {
                    layerObj = new AEObject.WebJsLayerObj(validLayerInfo.layer, workAreaStart, workAreaEnd, frameDuration, this.isEnterAnim, this.isLoopAnim, validLayerInfo.isTrackMatte, this.unit);
                }
                else {
                    layerObj = new AEObject.WebCssLayerObj(validLayerInfo.layer, workAreaStart, workAreaEnd, frameDuration, this.isEnterAnim, this.isLoopAnim, validLayerInfo.isTrackMatte, this.unit);
                }
                while (true) {
                    var cssName = "z_".concat(layerObj.name, "_").concat(Utils.prefixZeroToInteger(globalNodeIdNumber, 3));
                    // Bug22：Windows 文件系统大小写不敏感，nameDir 用全小写 key 去重（z_BG_000 与 z_bg_000 视为同名，
                    // 否则两个图层分配不同 nodeName 却写到同一文件路径，导出时报"文件已存在，是否覆盖"）。
                    var cssNameLower = cssName.toLowerCase();
                    if (!(cssNameLower in this.nameDir)) {
                        this.nameDir[cssNameLower] = layerObj.index;
                        layerObj.nodeName = cssName;
                        break;
                    }
                    globalNodeIdNumber += 1;
                }
                layerObj.initBackgroundValue(BACKGROUND_COLOR, frameDuration, frameRate, this.atlasShape);
                validLayerInfo.layerObj = layerObj;
                layerObj.needZIndex = this.needZIndex;
                // 被遮罩图层持有其遮罩层的图层对象（遮罩层先于子图层创建，引用可直接建立），
                // 用于把 mask 输出到被遮罩图层自身，避免挂在遮罩层 div 上裁剪到未设置遮罩的子图层。
                if (validLayerInfo.trackMatteSub && validLayerInfo.trackMatteSub.layerObj) {
                    layerObj.trackMatteLayerObj = validLayerInfo.trackMatteSub.layerObj;
                }
                if (validLayerInfo.subLayers) {
                    var subWorkAreaStart = workAreaStart;
                    var subWorkAreaEnd = workAreaEnd;
                    var subFrameDuration = frameDuration;
                    var subFrameRate = frameRate;
                    if (validLayerInfo.isSubComp) {
                        subWorkAreaStart = subWorkAreaStart - validLayerInfo.layer.startTime;
                        subWorkAreaEnd = subWorkAreaEnd - validLayerInfo.layer.startTime;
                        subFrameRate = validLayerInfo.layer.source.frameRate;
                        subFrameDuration = 1 / subFrameRate;
                    }
                    this.initLayerObjRecurve(validLayerInfo.subLayers, subWorkAreaStart, subWorkAreaEnd, subFrameDuration, subFrameRate);
                }
            }
        };
        // 遮罩代理链：遮罩层 div 的 mask 会裁剪整个子树，误伤"父链经过遮罩层、但自身未设置遮罩"的子图层
        // （如超框角色是遮罩层 Subtract 6 的孙级、本身无 track matte，AE 中不被裁剪、CSS 却被裁剪）。
        // 修复：为该图层重建父链——在遮罩层 div 外为父链每一层建"空节点代理"（原样复制位置/transform/transform-origin/动画，
        // 不复制 background/mask/opacity），该图层挂到代理链最内层：既脱离 mask 裁剪，又通过嵌套代理保持 AE 的父级变换继承。
        ExportHtmlFiles.prototype.buildTrackMatteProxyChains = function (validLayerInfos) {
            var _this = this;
            var allSubs = [];
            (function collect(subs) {
                for (var i = 0; i < subs.length; i++) {
                    allSubs.push(subs[i]);
                    if (subs[i].subLayers) {
                        collect(subs[i].subLayers);
                    }
                }
            })(validLayerInfos);
            var subByLayer = {};
            for (var i = 0; i < allSubs.length; i++) {
                subByLayer[allSubs[i].layer.index] = allSubs[i];
            }
            var depthOf = function (sub) {
                var d = 0;
                var l = sub.layer;
                while (l && l.parent) {
                    d++;
                    l = l.parent;
                }
                return d;
            };
            // 收集需要代理的层：父链（AVLayer.parent）经过遮罩层、自身未设置遮罩且不是遮罩层
            var needProxy = [];
            for (var i = 0; i < allSubs.length; i++) {
                var sub = allSubs[i];
                if (sub.isProxy || sub.isTrackMatte || sub.layer.hasTrackMatte) {
                    continue;
                }
                var chainRev = [];
                var found = false;
                var p = sub.layer.parent;
                while (p) {
                    var pSub = subByLayer[p.index];
                    if (pSub && pSub.isTrackMatte) {
                        chainRev.push(pSub);
                        found = true;
                        break;
                    }
                    chainRev.push(pSub);
                    p = p.parent;
                }
                if (found) {
                    chainRev.reverse(); // [A(遮罩层), ..., P1(X 的父)]
                    needProxy.push({ sub: sub, chain: chainRev, depth: depthOf(sub) });
                }
            }
            if (needProxy.length == 0) {
                return;
            }
            // 叶子优先（深层先处理），避免把已挂代理的子层再次摘出
            needProxy.sort(function (a, b) { return b.depth - a.depth; });
            for (var i = 0; i < needProxy.length; i++) {
                var item = needProxy[i];
                var X = item.sub;
                var chain = item.chain;
                if (X.layerObj == null) { continue; }
                // Bug20 修复：遮罩层自身无父级（parent=null，根层）时，旧代码 chain[0].layer.parent.index 抛 "TypeError: null 不是对象"。
                // 代理链插入位置改为：遮罩层在其父级 subLayers 中、或根列表（validLayerInfos）中的位置之前。
                var anchorSub = null;
                var anchorList = null;
                var anchorParent = chain[0].layer.parent;
                if (anchorParent) {
                    anchorSub = subByLayer[anchorParent.index];
                    if (!anchorSub) { continue; }
                    anchorList = anchorSub.subLayers;
                }
                else {
                    anchorList = validLayerInfos;
                }
                // 代理链插入位置：遮罩层 A 在 anchorList 中的位置之前。
                // getAnimDivString 倒序输出 subLayers（数组靠前的元素 DOM 靠后、渲染在上层），
                // 代理链排在 A 前 → 被代理图层渲染在遮罩层内容之上，与 AE 中子图层渲染在父级之上的层级一致。
                var anchorIdx = -1;
                if (anchorList) {
                    for (var m = 0; m < anchorList.length; m++) {
                        if (anchorList[m] === chain[0]) {
                            anchorIdx = m;
                            break;
                        }
                    }
                }
                var prevProxy = null;
                for (var k = 0; k < chain.length; k++) {
                    var proxySub = {
                        layer: chain[k].layer,
                        isSubComp: false,
                        isTrackMatte: false,
                        isProxy: true,
                        trackMatteSub: undefined,
                        subLayers: [],
                        layerObj: null
                    };
                    proxySub.layerObj = this.createProxyLayerObj(chain[k].layerObj);
                    // 代理链整体代表被代理图层 X 的层级（z-index = 1000 - X.index），与 AE 中 X 的面板位置一致；
                    // 链内各层同值，靠嵌套保持顺序即可。
                    proxySub.layerObj.zIndex = 1000 - X.layer.index;
                    if (prevProxy) {
                        prevProxy.subLayers.push(proxySub);
                    }
                    else {
                        if (!anchorList) {
                            anchorList = [];
                            if (anchorSub) {
                                anchorSub.subLayers = anchorList;
                            }
                        }
                        if (anchorIdx >= 0) {
                            anchorList.splice(anchorIdx, 0, proxySub);
                        }
                        else {
                            anchorList.push(proxySub);
                        }
                    }
                    prevProxy = proxySub;
                }
                // X 从原父摘出，挂到代理链最内层
                var xParentSub = subByLayer[X.layer.parent.index];
                if (xParentSub && xParentSub.subLayers) {
                    var idx = xParentSub.subLayers.indexOf(X);
                    if (idx >= 0) {
                        xParentSub.subLayers.splice(idx, 1);
                    }
                }
                prevProxy.subLayers.push(X);
            }
        };
        // 代理图层对象：浅拷贝原图层对象（字段），nodeName 唯一化，清掉不随父级继承的内容
        // （opacity/背景/遮罩/精灵图）；方法经原型链复用原类。
        ExportHtmlFiles.prototype.createProxyLayerObj = function (src) {
            function Bridge() { }
            Bridge.prototype = src;
            var proxy = new Bridge();
            for (var k in src) {
                if (Object.prototype.hasOwnProperty.call(src, k)) {
                    proxy[k] = src[k];
                }
            }
            var cssName = '';
            while (true) {
                cssName = "z_".concat(src.name, "_proxy_").concat(Utils.prefixZeroToInteger(globalNodeIdNumber, 3));
                if (!(cssName in this.nameDir)) {
                    this.nameDir[cssName] = src.index;
                    proxy.nodeName = cssName;
                    break;
                }
                globalNodeIdNumber += 1;
            }
            proxy.isProxy = true;
            proxy.isTrackMatte = false;
            proxy.isInSvgDiv = false;
            proxy.backgroundColor = '';
            proxy.backgroundSource = undefined;
            proxy.opacityBezierFrameInfos = undefined;
            if (proxy.allNormalFrameInfos) {
                var clean = {};
                for (var k2 in proxy.allNormalFrameInfos) {
                    if (k2 != Types.PropertyName.Opacity) {
                        clean[k2] = proxy.allNormalFrameInfos[k2];
                    }
                }
                proxy.allNormalFrameInfos = clean;
            }
            proxy.startOpacity = 1;
            return proxy;
        };
        // 遮罩独立动画（方案3）的硬限制检查：遮罩层动画只能翻译成 mask-position / mask-size / opacity，
        // 旋转与镜像无法表达；序列帧遮罩与位移/缩放会争用同一条 mask-position 动画轨。全部明确报错，不静默丢动画。
        ExportHtmlFiles.prototype.checkMatteIndependentLimits = function (layerObj) {
            var layer = layerObj.layer;
            if (this.matteSvgMode && layerObj.isSpriteAnim()) {
                // SVG 模式下遮罩形状是 <image>，序列帧要用 clipPath 窗口 + 图集位移重写，第一版未做。
                AEUtils.throwLayerError(layer, '为序列帧遮罩层，"遮罩独立动画SVG(实验)"暂不支持，请保持默认导出或改用单张图片遮罩');
            }
            if (!this.matteSvgMode && layerObj.isSpriteAnim()) {
                // 方案3 的 mask-image 是整张图集：mask-size 只能整体缩放、无"单帧窗口"概念，
                // 图集的全部帧会同时成为遮罩区域（与 AE 单帧显示严重不符）。第一版明确报错，不静默产错。
                AEUtils.throwLayerError(layer, '为序列帧遮罩层，"遮罩独立动画(实验)"暂不支持（CSS mask 图像无单帧窗口，图集会整体成为遮罩），请保持默认导出或改用单张图片遮罩');
            }
            var rotationProp = null;
            try {
                rotationProp = layer.rotation;
            }
            catch (eRot) {
                rotationProp = null;
            }
            if (rotationProp == null) {
                try {
                    rotationProp = layer.zRotation;
                }
                catch (eRotZ) {
                    rotationProp = null;
                }
            }
            if (rotationProp) {
                var rotated = false;
                try {
                    if (rotationProp.numKeys == 0) {
                        rotated = (rotationProp.value != 0);
                    }
                    else {
                        // 只报"动画区间内真实发生旋转"的遮罩层：全零关键帧、或关键帧全在工作区外（区间内恒 0°）
                        // 是合法工程，误报会无谓拦下整个导出。
                        for (var rk = 1; rk <= rotationProp.numKeys; rk++) {
                            var rkt = rotationProp.keyTime(rk);
                            if (rkt >= layerObj.startTime - 0.01 && rkt <= layerObj.endTime + 0.01 && rotationProp.keyValue(rk) != 0) {
                                rotated = true;
                                break;
                            }
                        }
                    }
                }
                catch (eRotVal) {
                    rotated = false;
                }
                if (rotated && !this.matteSvgMode) {
                    AEUtils.throwLayerError(layer, '为遮罩层且带旋转，"遮罩独立动画"模式无法表达遮罩旋转（CSS mask 只能平移/缩放），请去掉旋转、或改用"遮罩独立动画SVG(实验)"（支持旋转）');
                }
            }
            var scaleProp = null;
            try {
                scaleProp = layer.scale;
            }
            catch (eScale) {
                scaleProp = null;
            }
            if (scaleProp) {
                var negativeScale = false;
                try {
                    var staticScale = scaleProp.value;
                    if (staticScale[0] < 0 || staticScale[1] < 0) {
                        negativeScale = true;
                    }
                    for (var sk = 1; sk <= scaleProp.numKeys; sk++) {
                        var keyScale = scaleProp.keyValue(sk);
                        if (keyScale[0] < 0 || keyScale[1] < 0) {
                            negativeScale = true;
                            break;
                        }
                    }
                }
                catch (eScaleVal) {
                }
                if (negativeScale && !this.matteSvgMode) {
                    AEUtils.throwLayerError(layer, '为遮罩层且带镜像/负缩放，"遮罩独立动画"模式无法表达（CSS mask-size 不接受负值），请改为正向缩放、或改用"遮罩独立动画SVG(实验)"（支持镜像）');
                }
            }
            // 序列帧遮罩已在上面统一报错（两个模式都不支持），这里的"序列帧+位移"检查不再需要。
            // 遮罩层的时间范围必须覆盖动画区间：包裹层的 mask 动画用 fill-mode both 保持首/末帧，
            // 无法表达"遮罩层不存在时内容应整体消失"。
            // 比较基准用 startTime/endTime 而非 workAreaStart/workAreaEnd：子合成递归会把 workAreaStart 前移为负
            //（子合成时间基），遮罩层 inPoint 在子合成内恒 >= 0，两者同基比较会恒误报"未覆盖"；
            // startTime/endTime 已被 correctStartAndEndTime 按 opacity 裁剪，渐显遮罩（首帧 opacity=0）不会误报。
            var matteInPoint = layer.inPoint;
            var matteOutPoint = layer.outPoint;
            if (matteInPoint > layerObj.startTime + 0.01 || matteOutPoint < layerObj.endTime - 0.01) {
                AEUtils.throwLayerError(layer, '为遮罩层，但其入点/出点没有覆盖动画区间，"遮罩独立动画"模式暂不支持（遮罩消失时机会不对），请把遮罩层的时间条拉满动画区间');
            }
        };
        ExportHtmlFiles.prototype.checkLayersAndInitDataRecurve = function (validLayerInfos, sizeMultiple, containerWidth, containerHeight) {
            // containerWidth/Height 缺省为根合成尺寸；递归进子合成时换成子合成尺寸（供遮罩包裹层使用）。
            if (containerWidth === undefined) {
                containerWidth = this.compObj.compWidth;
                containerHeight = this.compObj.compHeight;
            }
            for (var _i = 0, validLayerInfos_3 = validLayerInfos; _i < validLayerInfos_3.length; _i++) {
                var validLayerInfo = validLayerInfos_3[_i];
                var layerObj = validLayerInfo.layerObj;
                if (this.unit == Unit.REM && layerObj.isSpriteAnim()) {
                    layerObj.isInSvgDiv = true;
                }
                layerObj.sizeMultiple = sizeMultiple;
                // 遮罩包裹层要覆盖"被遮罩层所在容器"的整个盒子（根合成或所在子合成），mask-position 才与图层 left/top 同坐标系。
                layerObj.containerWidth = containerWidth;
                layerObj.containerHeight = containerHeight;
                // 高斯模糊边界检查（Bug17）：CSS filter 作用于整个 div 子树、且会创建 stacking context（与遮罩/z 序/3D preserve-3d 冲突），
                // 而 AE 效果只作用于本图层。普通父级图层（有子图层且非子合成）/遮罩层/被遮罩层/3D 图层上的模糊忽略并提示；
                // 子合成图层（isSubComp）不忽略：AE 里效果作用于子合成整体，CSS filter 加在子合成 div 上正好等价（整个子树模糊）。
                if (layerObj.blurInfo &&
                    ((validLayerInfo.subLayers && !validLayerInfo.isSubComp) || layerObj.isTrackMatte || layerObj.layer.hasTrackMatte || layerObj.threeDLayer)) {
                    if (this.ignoredBlurLayerNames == undefined) {
                        this.ignoredBlurLayerNames = [];
                    }
                    this.ignoredBlurLayerNames.push(layerObj.layer.name);
                    layerObj.blurInfo = null;
                }
                if (layerObj.isTrackMatte && layerObj.backgroundSource) {
                    this.maskImagesUrls.push(" url('".concat(layerObj.backgroundSource.cssImagePath, "')"));
                }
                // 遮罩独立动画边界（方案3：遮罩动画只能翻译成 mask-position / mask-size / opacity）：
                // 旋转与镜像无法用 mask 属性表达；序列帧遮罩与位移/缩放会争用同一条 mask-position 属性轨。
                if (this.matteIndependent && layerObj.isTrackMatte) {
                    this.checkMatteIndependentLimits(layerObj);
                    // 纯色遮罩层（无 backgroundSource）：方案3 无 mask-image 可用、SVG 模式会输出 href="" 空地址，
                    // 两个模式的产物都会静默失去遮罩，第一版明确报错。
                    if (!layerObj.backgroundSource) {
                        AEUtils.throwLayerError(layerObj.layer, '为纯色遮罩层，"遮罩独立动画"暂不支持（需要图片遮罩），请将纯色层转成图片、或保持默认导出');
                    }
                    if (this.matteSvgMode) {
                        // SVG 用户坐标不认 rem/rpx：遮罩层的 transform 关键帧必须输出 px（viewBox 负责换算）。
                        // 该 layerObj 的 unit 只被 SVG 输出通道使用（它的 getCssItemCode 已被跳过），改动无副作用。
                        layerObj.unit = Unit.PX;
                    }
                }
                if (this.matteIndependent && layerObj.trackMatteLayerObj) {
                    // 被遮罩层带有子图层：旧模式靠代理链让子图层脱离 mask，本模式没有代理链，
                    // 子图层会被包裹层的 mask 连带裁剪（AE 里轨道遮罩只作用于被遮罩层自身）→ 明确报错。
                    if (validLayerInfo.subLayers && !validLayerInfo.isSubComp) {
                        AEUtils.throwLayerError(layerObj.layer, '为被遮罩层且带有子图层，"遮罩独立动画"暂不支持（子图层会被遮罩连带裁剪），请先解除子图层的父级、或保持默认导出');
                    }
                    // 移动端(rem) + 被遮罩层序列帧：引擎的 rem 序列帧通道（isInSvgDiv）会把该层输出成
                    // 遗留 SVG 结构、绕过包裹层 → 遮罩静默丢失。第一版明确报错（PC px 无此问题）。
                    if (this.unit == Unit.REM && layerObj.isSpriteAnim()) {
                        AEUtils.throwLayerError(layerObj.layer, '为被遮罩层且是序列帧，移动端(rem)导出与"遮罩独立动画"暂不兼容，请改用PC(px)单位、或保持默认导出');
                    }
                }
                if (validLayerInfo.subLayers) {
                    var subContainerWidth = containerWidth;
                    var subContainerHeight = containerHeight;
                    if (validLayerInfo.isSubComp && validLayerInfo.layer.source) {
                        subContainerWidth = validLayerInfo.layer.source.width;
                        subContainerHeight = validLayerInfo.layer.source.height;
                    }
                    this.checkLayersAndInitDataRecurve(validLayerInfo.subLayers, layerObj.isSpriteAnim() ? 1 : sizeMultiple, subContainerWidth, subContainerHeight);
                }
            }
        };
        ExportHtmlFiles.prototype.exportFiles = function (exportPath, name) {
            var _this = this;
            if (this.customName.length == 0) {
                this.customName = name;
            }
            // 高斯模糊忽略提示（Bug17）：导出前汇总被忽略的模糊图层，一次性提示（不打断导出）。
            if (this.ignoredBlurLayerNames && this.ignoredBlurLayerNames.length > 0) {
                alert('以下图层的高斯模糊未导出：CSS 的 filter 作用于整个 div 子树（含嵌套子图层），而 AE 效果只作用于本图层；遮罩层/被遮罩层/3D 图层上的 filter 还会破坏 z 序与 3D 透视。请把模糊移到叶子图层（无子图层的图层）上：\n' + this.ignoredBlurLayerNames.join('\n'));
            }
            var folderPath = exportPath + '/' + this.subFolderPath;
            // 共享全局已导出表：同源图层（同素材同标记）跨合成复用同一张图，避免批量导出重复导出；
            // 同名不同源由全局 nameDir 顺延文件名，各自正确导出（见 globalExportedImageLayerObj 注释）。
            var exportedImageLayerObj = globalExportedImageLayerObj;
            Utils.createFolder(folderPath);
            this.iterateOverAllLayerInfos(this.validLayerInfos, function (validLayerInfo) {
                var layerObj = validLayerInfo.layerObj;
                if (AEUtils.isValidLayerExportAsImage(validLayerInfo)) {
                    var key = Utils.getKeyOfExportedImageLayerObj(layerObj.layer.source, validLayerInfo.markerSpriteInfo);
                    if (key in exportedImageLayerObj) {
                        var imageLayerObj = exportedImageLayerObj[key];
                        layerObj.backgroundColor = imageLayerObj.backgroundColor;
                        layerObj.backgroundSource = imageLayerObj.backgroundSource;
                    }
                    else {
                        _this.imageLayers.push(layerObj);
                        exportedImageLayerObj[key] = layerObj;
                    }
                }
            });
            var jsString = this.getJSCode();
            var hasJs = jsString.length > 30;
            // 遮罩独立动画模式下遮罩层不再嵌套被遮罩层，mask 不会泄漏到子树 → 代理链失去意义，整体跳过。
            if (!this.matteIndependent) {
                this.buildTrackMatteProxyChains(this.validLayerInfos);
            }
            var animDivString = this.getAnimDivString(this.validLayerInfos);
            var cssString = this.getCSSCode();
            cssString += "\n/* \u8BE5CSS\u6837\u5F0F\u53EA\u662F\u4E3A\u4E86\u672C\u5730\u9884\u89C8\uFF0C\u5F00\u53D1\u8BF7\u52FF\u4F7F\u7528\u3002 */\n#hide-div-load-mask-img {\n  position: absolute;\n  background-image:".concat(this.maskImagesUrls.join(','), ";\n  visibility: hidden;\n}\n");
            // Bug23\uFF1Arpx \u662F\u5C0F\u7A0B\u5E8F\u5355\u4F4D\uFF0C\u6D4F\u89C8\u5668\u89E3\u6790\u65F6\u76F4\u63A5\u4E22\u5F03 rpx \u58F0\u660E\uFF08\u65E0\u6548\u503C\u4E0D\u8FDB\u5165\u6837\u5F0F\u8868\uFF0C\u8FD0\u884C\u65F6\u65E0\u6CD5\u6362\u7B97\uFF09\u3002
            // \u9884\u89C8\u6587\u4EF6\uFF08css/html\uFF09\u751F\u6210\u65F6 rpx\u2192px\uFF08\u6570\u503C 1:1\uFF0C\u4E0E\u5408\u6210\u50CF\u7D20\u4E00\u81F4\uFF0C750rpx=750px=\u5408\u6210\u5BBD\uFF09\uFF1Bvue \u4FDD\u6301 rpx\uFF08\u5C0F\u7A0B\u5E8F\u4EA7\u7269\u4E0D\u52A8\uFF09\u3002
            var previewCss = this.unit == Unit.RPX ? cssString.replace(/rpx/g, 'px') : cssString;
            if (hasJs) {
                Utils.saveStringToFile("".concat(folderPath, "/").concat(this.customName, ".js"), jsString);
            }
            var htmlString = this.htmlTemplate.getDemoHtmlString(this.compObj.compWidth, this.compObj.compHeight, animDivString, hasJs, this.customName, this.sizeMultiple);
            Utils.saveStringToFile("".concat(folderPath, "/").concat(this.customName, ".html"), htmlString);
            Utils.saveStringToFile("".concat(folderPath, "/").concat(this.customName, ".css"), previewCss);
            var vueString = this.htmlTemplate.getVueString(animDivString, jsString, cssString, hasJs);
            Utils.saveStringToFile("".concat(folderPath, "/").concat(this.customName, "_vue2.vue"), vueString);
            var canvasAnimString = this.getCanvasAnim();
            if (canvasAnimString.length > 0) {
                Utils.saveStringToFile("".concat(folderPath, "/").concat(this.customName, "_canvas_anim.js"), canvasAnimString);
            }
        };
        ExportHtmlFiles.prototype.getAnimDivString = function (validLayerInfos) {
            var divCode = '';
            for (var i = validLayerInfos.length - 1; i >= 0; i--) {
                var layerInfo = validLayerInfos[i];
                var layerObj = layerInfo.layerObj;
                // 遮罩独立动画：遮罩层不输出节点。必须放在 isInSvgDiv 分支之前——
                // rem 单位的序列帧遮罩层会被标 isInSvgDiv，晚于此处判断会输出遗留 SVG 异物。
                if (this.matteIndependent && layerObj.isTrackMatte) {
                    continue;
                }
                if (layerObj.isInSvgDiv) {
                    divCode += "\n        <!-- \u8282\u70B9\u540D\uFF1A".concat(layerObj.layer.name, " -->\n        <!-- \u79FB\u52A8\u7AEF\u4F7F\u7528\uFF0C\u8BF7\u52A1\u5FC5\u4FDD\u8BC1\u4EE5\u4E0B\u7ED3\u6784\u548C\u53C2\u6570\u5B8C\u6574\uFF01\uFF01\u590D\u7528\u8BF7\u6CE8\u610F\u8282\u70B9id\u4E0D\u80FD\u91CD\u590D\uFF01\uFF01 -->\n        <svg id=\"").concat(layerObj.getNodeName(), "\" class=\"").concat(layerObj.getNodeName(), "\" viewBox=\"0,0,").concat(layerObj.imageWidth, ",").concat(layerObj.imageHeight, "\">\n            <!-- \u4E0A\u9762\u8282\u70B9\u7684viewBox\u548C\u4E0B\u9762\u8282\u70B9\u7684width\u3001height\u7684\u503C\u7981\u6B62\u4FEE\u6539\u548C\u5220\u9664\uFF0C\u5982\u679C\u9700\u8981\u4FEE\u6539\uFF0C\u53EF\u4EE5\u8BF7\u52A8\u753B\u91CD\u65B0\u8F93\u51FA -->\n            <foreignObject width=\"").concat(layerObj.imageWidth, "\" height=\"").concat(layerObj.imageHeight, "\">\n                <div id=\"").concat(layerObj.getNodeName(), "-under-svg\" class=\"").concat(layerObj.getNodeName(), "-under-svg\">placeholder(\u8FD9\u4E2Adiv\u4E4B\u95F4\u5FC5\u987B\u5F97\u6709\u5185\u5BB9\uFF0C\u6240\u4EE5\u7981\u6B62\u5220\u9664\uFF0C\u4F46\u53EF\u4EE5\u66FF\u6362\u6210\u5176\u4ED6\u5185\u5BB9)</div>\n            </foreignObject>\n        </svg>");
                }
                else {
                    // \u906E\u7F69\u72EC\u7ACB\u52A8\u753B\uFF1A\u906E\u7F69\u5C42\u4E0D\u8F93\u51FA\u8282\u70B9\uFF1B\u88AB\u906E\u7F69\u5C42\u5916\u9762\u5957\u4E00\u5C42\u9759\u6001\u5305\u88F9 div \u627F\u8F7D mask\u3002
                    var matteWrapperClass = null;
                    if (this.matteIndependent && layerObj.trackMatteLayerObj) {
                        matteWrapperClass = layerObj.getNodeName() + '_mask';
                        if (this.matteSvgMode) {
                            // SVG \u6A21\u5F0F\uFF1A\u906E\u7F69\u5F62\u72B6\u8FDB <mask> \u91CC\u7684 <g><image>\uFF08<g> \u627F\u8F7D\u53D8\u6362\u52A8\u753B\uFF09\uFF0C
                            // \u5185\u5BB9\u7528 <foreignObject> \u539F\u6837\u5305\u4F4F\u539F\u6765\u7684 div\uFF08\u96EA\u78A7\u56FE/\u5B50\u6811/blend/\u5185\u90E8 z-index \u5168\u4FDD\u7559\uFF09\u3002
                            // viewBox \u4E0E\u5185\u90E8\u51E0\u4F55\u7EDF\u4E00\u7528"\u5DF2\u4E58 sizeMultiple \u7684\u50CF\u7D20"\uFF0C<svg> \u5BBD\u9AD8\u7528\u5F53\u524D\u5355\u4F4D \u2192 rem/rpx \u81EA\u52A8\u6362\u7B97\u3002
                            var matteObj = layerObj.trackMatteLayerObj;
                            var matteMultiple = matteObj.sizeMultiple;
                            var viewW = Utils.round(layerObj.containerWidth * matteMultiple, 0);
                            var viewH = Utils.round(layerObj.containerHeight * matteMultiple, 0);
                            var maskId = matteWrapperClass + '_id';
                            divCode += "\n        <!-- \u906E\u7F69\u7EC4\uFF08\u906E\u7F69\u72EC\u7ACB\u52A8\u753B\u00B7SVG\uFF09\uFF1A\u906E\u7F69\u5C42=".concat(matteObj.layer.name, " -->")
                                + "\n        <svg class=\"".concat(matteWrapperClass, "\" viewBox=\"0 0 ").concat(viewW, " ").concat(viewH, "\">")
                                + "\n            <defs>"
                                + "\n                <mask id=\"".concat(maskId, "\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"").concat(viewW, "\" height=\"").concat(viewH, "\" style=\"mask-type:alpha\">")
                                + "\n                    <g class=\"".concat(matteWrapperClass, "_g\"><image href=\"").concat(matteObj.backgroundSource ? matteObj.backgroundSource.cssImagePath : '', "\" x=\"").concat(Utils.round(matteObj.left * matteMultiple, 0), "\" y=\"").concat(Utils.round(matteObj.top * matteMultiple, 0), "\" width=\"").concat(Utils.round(matteObj.imageWidth * matteMultiple, 0), "\" height=\"").concat(Utils.round(matteObj.imageHeight * matteMultiple, 0), "\"/></g>")
                                + "\n                </mask>"
                                + "\n            </defs>"
                                + "\n            <g mask=\"url(#".concat(maskId, ")\">")
                                + "\n            <foreignObject x=\"0\" y=\"0\" width=\"".concat(viewW, "\" height=\"").concat(viewH, "\">");
                        }
                        else {
                            divCode += "\n        <!-- \u906E\u7F69\u5305\u88F9\u5C42\uFF08\u906E\u7F69\u72EC\u7ACB\u52A8\u753B\uFF09\uFF1A\u906E\u7F69\u5C42=".concat(layerObj.trackMatteLayerObj.layer.name, " -->\n        <div class=\"").concat(matteWrapperClass, "\">");
                        }
                    }
                    divCode += "\n        <!-- \u8282\u70B9\u540D\uFF1A".concat(layerObj.layer.name, " -->\n        <div id=\"").concat(layerObj.getNodeName(), "\" class=\"").concat(layerObj.getNodeName(), "\">\n");
                    if (layerObj.backgroundColor) {
                        divCode += '    ' + layerObj.name + '\n';
                    }
                    if (layerInfo.subLayers) {
                        divCode += this.getAnimDivString(layerInfo.subLayers);
                    }
                    divCode += '\n\t\t</div>';
                    if (matteWrapperClass) {
                        if (this.matteSvgMode) {
                            divCode += "\n            </foreignObject>\n            </g>\n        </svg>";
                        }
                        else {
                            divCode += '\n\t\t</div>';
                        }
                    }
                }
            }
            return divCode;
        };
        ExportHtmlFiles.prototype.getCSSCode = function () {
            var cssCode = '';
            var matteIndependent = this.matteIndependent;
            var matteSvgMode = this.matteSvgMode;
            var svgUnit = this.unit;
            var needZIndex = this.needZIndex;
            this.iterateOverAllLayerInfos(this.validLayerInfos, function (layerInfo) {
                var layerObj = layerInfo.layerObj;
                // 遮罩独立动画：遮罩层不再输出为 DOM 节点，它的静态样式与动画全部落到被遮罩层的包裹层上。
                if (matteIndependent && layerObj.isTrackMatte) {
                    return;
                }
                cssCode += layerObj.getCssItemCode(layerInfo.isSubComp);
                cssCode += layerObj.getCSSPropertyAnimCode();
                cssCode += layerObj.getCSSBackgroundAnimCode();
                if (matteIndependent && layerObj.trackMatteLayerObj) {
                    var wrapperZIndex = undefined;
                    if (needZIndex && !layerObj.threeDLayer) {
                        // 包裹层顶替被遮罩层参与 z 序（Bug14 口径）；被遮罩层自身的 z-index 留在包裹层内部，无副作用。
                        wrapperZIndex = layerObj.zIndex !== undefined ? layerObj.zIndex : (1000 - layerObj.layer.index);
                    }
                    if (matteSvgMode) {
                        var svgClass = layerObj.getNodeName() + '_mask';
                        cssCode += layerObj.trackMatteLayerObj.getMatteSvgCssCode(svgClass, svgClass + '_g', layerObj.containerWidth, layerObj.containerHeight, wrapperZIndex, svgUnit);
                    }
                    else {
                        cssCode += layerObj.trackMatteLayerObj.getMatteWrapperCssCode(layerObj.getNodeName() + '_mask', layerObj.containerWidth, layerObj.containerHeight, wrapperZIndex);
                    }
                    // 包裹层/svg 容器设了 pointer-events:none（不拦截点击），内容 div 单独恢复交互。
                    cssCode += "\n.".concat(layerObj.getNodeName(), "\n{\n\tpointer-events: auto;\n}\n\n");
                }
            });
            return cssCode;
        };
        ExportHtmlFiles.prototype.getCanvasAnim = function () {
            var canvasAnim = '';
            var unsupportedSpriteNames = [];
            this.iterateOverAllLayerInfos(this.validLayerInfos, function (layerInfo) {
                var layerObj = layerInfo.layerObj;
                var code = layerObj.getCanvasAnim();
                // 此前"该方式不支持间隔帧的动画"这句中文提示会被当 JS 拼进 _canvas_anim.js，
                // 首行成了裸中文标识符（汉字是合法标识符字符，语法检查能过）→ 整个辅助文件在
                // 加载时抛 ReferenceError，后面的 Frame.create 一次都不执行，且没有任何提示。
                // 这里跳过该图层，说明改为写进产物注释（见下方），不打断用户。
                if (code == '该方式不支持间隔帧的动画') {
                    unsupportedSpriteNames.push(layerObj.layer.name);
                    return;
                }
                canvasAnim += code;
            });
            // 被跳过的图层不弹窗：_canvas_anim.js 是给前端抄的附带产物（主产物 html/css/js/vue
            // 不依赖它、也不受此影响），说明写进文件本身比弹窗更贴身，也不会打断普通导出。
            var skippedNote = '';
            if (unsupportedSpriteNames.length > 0) {
                skippedNote += '// 以下图层为「间隔帧」动画（Sprite 标记含多段，段与段之间存在空档），\n';
                skippedNote += '// Canvas 的 Frame.create 只能连续播帧、无法表达空档，故未生成对应代码：\n';
                for (var ni = 0; ni < unsupportedSpriteNames.length; ni++) {
                    skippedNote += '//   - ' + unsupportedSpriteNames[ni] + '\n';
                }
                skippedNote += '\n';
            }
            if (canvasAnim.length > 0) {
                canvasAnim = "import { Frame } from 'leihuo-util'\n// 注意，这里面不包含遮罩动画\n\n" + skippedNote + canvasAnim;
            }
            else {
                // 一个可用图层都没有时也留下说明，而不是产出空文件
                canvasAnim = skippedNote;
            }
            return canvasAnim;
        };
        ExportHtmlFiles.prototype.getJSCode = function () {
            var jsCode = 'function setAnimation() {\n';
            var eventInfos = AEUtils.getEventsInfo(this.compObj.workAreaStart, this.compObj.frameDuration);
            if (eventInfos.length > 0) {
                for (var _i = 0, eventInfos_1 = eventInfos; _i < eventInfos_1.length; _i++) {
                    var eventInfo = eventInfos_1[_i];
                    var time = eventInfo.frames * this.compObj.frameDuration * 1000;
                    var eventName = eventInfo.eventName;
                    jsCode += "\tsetTimeout( ".concat(eventName, ", ").concat(Utils.round(time, 0), ");\n");
                }
            }
            var allJsPropertyAnimCode = '';
            this.iterateOverAllLayerInfos(this.validLayerInfos, function (layerInfo) {
                var layerObj = layerInfo.layerObj;
                allJsPropertyAnimCode += layerObj.getJSPropertyAnimCode();
            });
            if (allJsPropertyAnimCode.length > 0) {
                jsCode += '\tvar myTimeline = new TimelineMax();\n';
                if (this.unit == Unit.REM) {
                    jsCode += '\tvar remToPx = parseInt(getComputedStyle(document.documentElement).fontSize) / 100;\n';
                }
                jsCode += allJsPropertyAnimCode;
            }
            jsCode += '}\n\n';
            if (eventInfos.length > 0) {
                for (var _a = 0, eventInfos_2 = eventInfos; _a < eventInfos_2.length; _a++) {
                    var eventInfo = eventInfos_2[_a];
                    var time = eventInfo.frames * this.compObj.frameDuration * 1000;
                    var eventName = eventInfo.eventName;
                    // 触发日志里带事件描述原文（中文）+ 触发图层名：开发扫控制台就能对上 AE 标注，
                    // 不必回 AE 里数时间点找图层。
                    var eventComment = String(eventInfo.comment == null ? "" : eventInfo.comment).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                    var commentSuffix = eventComment ? eventComment + " " : "";
                    var evLayerNames = "";
                    if (eventInfo.layerNames && eventInfo.layerNames.length > 0) {
                        evLayerNames = String(eventInfo.layerNames.join("、")).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
                        evLayerNames = " [图层: " + evLayerNames + "]";
                    }
                    jsCode += "function ".concat(eventName, "() { \n \tconsole.log(\"\u5728").concat(Utils.round(time, 0), "\u6BEB\u79D2\u89E6\u53D1\u4E86\u4E8B\u4EF6 ").concat(commentSuffix).concat(eventName, evLayerNames, " \") \n}\n \n");
                }
            }
            return jsCode;
        };
        ExportHtmlFiles.prototype.iterateOverAllLayerInfos = function (validLayerInfos, callback) {
            for (var i = 0; i < validLayerInfos.length; i++) {
                var layerInfo = validLayerInfos[i];
                callback(layerInfo);
                if (layerInfo.subLayers) {
                    this.iterateOverAllLayerInfos(layerInfo.subLayers, callback);
                }
            }
        };
        return ExportHtmlFiles;
    }(AEObject.ExportFiles));
    AEObject.ExportHtmlFiles = ExportHtmlFiles;
    // 复位本模块的跨实例缓存。这些缓存是为「一次批量导出内多个合成」共享而设的，但引擎一旦被
    // eval 就常驻（aetoolsEnsureBundledExportEngine 有"已加载即返回"的守卫），缓存会跨导出存活：
    // 第二次导出时 globalNodeNameDir 仍装着上次的节点名 → 每个节点名顺延一位（z_x_000 → z_x_001）；
    // globalExportedImageLayerObj 仍装着上次的图层对象 → 每个图层都命中"已导出"，imageLayers 为空、
    // imgs/ 不再产出图片。表现为"点一次能导出，再点一次就没有输出"。
    // 由顶层 exportFiles() 在每次导出开始时调用，保证"每次导出"才是缓存的生命周期。
    AEObject.resetHtmlExportCaches = function () {
        globalNodeNameDir = {};
        globalNodeIdNumber = 0;
        globalExportedImageLayerObj = {};
    };
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var SaveImageType = Types.SaveImageType;
    var JsonLayerObj = (function (_super) {
        __extends(JsonLayerObj, _super);
        function JsonLayerObj(selectedLayer, workAreaStart, workAreaEnd, frameDuration) {
            var _this = _super.call(this, selectedLayer, workAreaStart, workAreaEnd, frameDuration) || this;
            _this.loopStartFrame = -1;
            _this.loopEndFrame = -1;
            _this.loopCount = 0;
            return _this;
        }
        JsonLayerObj.prototype.initSpriteImages = function (frameRate) {
            var srcObj = this.layer.source;
            // Bug19：文字/形状/空对象图层 source 为 null（AE 行为），直接访问 srcObj.duration 抛 "TypeError: null 不是对象"（getValidLayers 已分类报错，这里是双保险）。
            if (srcObj != null && srcObj.duration > 0) {
                var layerImgInfo = this.getLayerImgInfo();
                var spriteInfo = this.getSpriteInfo(this.frameDuration);
                if (spriteInfo.allSpriteNum == 1) {
                    this.spriteImages = AEUtils.generateSingleFrameData(spriteInfo.name, spriteInfo.startTime, frameRate, layerImgInfo);
                    this.spriteImages.cssImagePath = this.spriteImages.cssImagePath.substring(3);
                }
                else {
                    this.spriteImages = AEUtils.generateSpriteImagesData(spriteInfo, layerImgInfo);
                }
            }
            else if (srcObj != null && srcObj.duration == 0 && srcObj instanceof FootageItem && !this.layer.nullLayer) {
                this.spriteImages = AEUtils.generateSingleImageData(srcObj, this.getNodeName());
                if (this.spriteImages) {
                    this.spriteImages.cssImagePath = this.spriteImages.cssImagePath.substring(3);
                }
            }
        };
        JsonLayerObj.prototype.savePicture = function (path, writePath) {
            if (!this.spriteImages)
                return;
            if ('cssImagePath' in this.spriteImages) {
                var targetFilePath = path + '/' + this.spriteImages.spriteName;
                var targetFile = new File(targetFilePath);
                if (targetFile.exists)
                    return;
                var outDir = writePath || path;
                var filePath = outDir + '/' + this.spriteImages.spriteName;
                // Bug22：staging（writePath）同名文件检查（同 WebLayerObj.savePicture，防"文件已存在"弹窗）。
                var stagingFile = new File(filePath);
                if (stagingFile.exists)
                    return;
                switch (this.spriteImages.saveImageType) {
                    case SaveImageType.SAVE_FROM_PSD:
                        AEUtils.savePsdAsPng(this.layer.source, filePath);
                        break;
                    case SaveImageType.SAVE_FROM_COMP:
                        AEUtils.saveFrameAsPng(this.layer.source, filePath, this.spriteImages);
                        break;
                    case Types.SaveImageType.COPY:
                        AEUtils.copySingleImage(this.layer.source, filePath);
                        break;
                }
            }
            else {
                var name = this.spriteImages.spriteInfo.name;
                var firstTarget = new File(path + '/sprite_' + name + '_0000.png');
                if (firstTarget.exists)
                    return;
                var outDir = writePath || path;
                AEUtils.saveSpriteImages(this.layer.source, this.spriteImages, outDir);
            }
        };
        JsonLayerObj.prototype.changeAndCollectImageInfo = function (frames, imageDic) {
            for (var ikey in frames) {
                if ('img' in frames[ikey]) {
                    var imageFull = frames[ikey]['img'];
                    var imageName = imageFull.substring(imageFull.lastIndexOf('/') + 1, imageFull.lastIndexOf('.'));
                    imageDic[imageName] = imageFull;
                    frames[ikey]['img'] = imageName;
                }
            }
        };
        JsonLayerObj.prototype.collectJsonData = function (offsetX, offsetY, isCocos) {
            var animStartFrame = Math.round(this.workAreaStart / this.frameDuration);
            var startFrame = Math.round(this.startTime / this.frameDuration);
            var endFrame = Math.round(this.endTime / this.frameDuration);
            if (this.loopInfo) {
                this.loopStartFrame = Math.round(this.loopInfo.startTime / this.frameDuration) - animStartFrame;
                this.loopCount = Math.round((this.endTime - this.loopInfo.startTime) / this.frameDuration);
                if (this.loopInfo.endTime) {
                    this.loopEndFrame = Math.round(this.loopInfo.endTime / this.frameDuration) - animStartFrame;
                }
            }
            var layerWidth = this.layer.width;
            var layerHeight = this.layer.height;
            var jsonObj = {
                name: this.getNodeName(),
                width: layerWidth,
                height: layerHeight,
                blendingMode: this.blendingMode,
                type: 'img'
            };
            var frameValue = this.frameData.getAllValueAtTime(this.startTime);
            var imageValue = '';
            if (this.spriteImages) {
                if ('cssImagePath' in this.spriteImages) {
                    imageValue = this.spriteImages.cssImagePath;
                }
                else {
                    imageValue = this.spriteImages.spriteNames[0];
                }
            }
            var anchorY = isCocos ? layerHeight - frameValue.anchor[1] : frameValue.anchor[1];
            var y = isCocos ? offsetY - frameValue.position[1] : offsetY + frameValue.position[1];
            var rotation = isCocos
                ? Utils.round(frameValue.rotation[0] * -1, 1)
                : Utils.round((frameValue.rotation[0] / 180) * Math.PI, 3);
            frameValue.visible = this.workAreaStart >= this.startTime && frameValue.visible;
            var frames = {
                0: {
                    anchorX: Utils.round(frameValue.anchor[0] / layerWidth, 3),
                    anchorY: Utils.round(anchorY / layerHeight, 3),
                    x: Utils.round(offsetX + frameValue.position[0], 1),
                    y: Utils.round(y, 1),
                    rotation: rotation,
                    scaleX: Utils.round(frameValue.scale[0], 4),
                    scaleY: Utils.round(frameValue.scale[1], 4),
                    alpha: Utils.round(frameValue.opacity, 2),
                    visible: frameValue.visible,
                    img: imageValue
                }
            };
            var isFrameVisible = frameValue.visible;
            for (var i = startFrame; i < endFrame; i++) {
                var currentFrameValue = this.frameData.getAllValueAtTime(i * this.frameDuration);
                var currentImageValue = this.getImageFromArray(i - startFrame, this.loopSprite);
                var frameValues = {};
                if (frameValue.anchor[0] != currentFrameValue.anchor[0]) {
                    frameValues['anchorX'] = Utils.round(currentFrameValue.anchor[0] / layerWidth, 3);
                    frameValue.anchor[0] = currentFrameValue.anchor[0];
                }
                if (frameValue.anchor[1] != currentFrameValue.anchor[1]) {
                    // 审查发现笔误：此处原本写成 currentFrameValue.position[1]，锚点 Y 有动画时产物 anchorY 取错值。
                    anchorY = isCocos ? layerHeight - currentFrameValue.anchor[1] : currentFrameValue.anchor[1];
                    frameValues['anchorY'] = Utils.round(anchorY / layerHeight, 3);
                    frameValue.anchor[1] = currentFrameValue.anchor[1];
                }
                if (frameValue.position[0] != currentFrameValue.position[0]) {
                    frameValues['x'] = Utils.round(offsetX + currentFrameValue.position[0], 1);
                    frameValue.position[0] = currentFrameValue.position[0];
                }
                if (frameValue.position[1] != currentFrameValue.position[1]) {
                    y = isCocos ? offsetY - currentFrameValue.position[1] : offsetY + currentFrameValue.position[1];
                    frameValues['y'] = Utils.round(y, 1);
                    frameValue.position[1] = currentFrameValue.position[1];
                }
                if (frameValue.rotation[0] != currentFrameValue.rotation[0]) {
                    rotation = isCocos
                        ? Utils.round(currentFrameValue.rotation[0] * -1, 1)
                        : Utils.round((currentFrameValue.rotation[0] / 180) * Math.PI, 3);
                    frameValues['rotation'] = rotation;
                    frameValue.rotation[0] = currentFrameValue.rotation[0];
                }
                if (frameValue.scale[0] != currentFrameValue.scale[0]) {
                    frameValues['scaleX'] = Utils.round(currentFrameValue.scale[0], 4);
                    frameValue.scale[0] = currentFrameValue.scale[0];
                }
                if (frameValue.scale[1] != currentFrameValue.scale[1]) {
                    frameValues['scaleY'] = Utils.round(currentFrameValue.scale[1], 4);
                    frameValue.scale[1] = currentFrameValue.scale[1];
                }
                if (frameValue.opacity != currentFrameValue.opacity) {
                    frameValues['alpha'] = Utils.round(currentFrameValue.opacity, 2);
                    frameValue.opacity = currentFrameValue.opacity;
                }
                if (frameValue.visible != currentFrameValue.visible) {
                    frameValues['visible'] = currentFrameValue.visible;
                    frameValue.visible = currentFrameValue.visible;
                    isFrameVisible = currentFrameValue.visible;
                }
                if (imageValue != currentImageValue) {
                    frameValues['img'] = currentImageValue;
                    imageValue = currentImageValue;
                }
                for (var key in frameValues) {
                    if (typeof frameValues[key] == 'function') {
                        continue;
                    }
                    if (i - animStartFrame > 0) {
                        frames[i - animStartFrame] = frameValues;
                    }
                    break;
                }
            }
            if (this.endTime < this.workAreaEnd && isFrameVisible) {
                frames[endFrame - animStartFrame] = { visible: false };
            }
            jsonObj['frames'] = frames;
            return jsonObj;
        };
        JsonLayerObj.prototype.getImageFromArray = function (index, loopSprite) {
            if (!this.spriteImages)
                return '';
            if ('cssImagePath' in this.spriteImages) {
                return this.spriteImages.cssImagePath;
            }
            else {
                if (loopSprite) {
                    index = index % this.spriteImages.spriteNames.length;
                }
                else {
                    index = index >= this.spriteImages.spriteNames.length ? this.spriteImages.spriteNames.length - 1 : index;
                }
                return this.spriteImages.spriteNames[index];
            }
        };
        return JsonLayerObj;
    }(AEObject.LayerObj));
    AEObject.JsonLayerObj = JsonLayerObj;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var ExportJsonFiles = (function (_super) {
        __extends(ExportJsonFiles, _super);
        function ExportJsonFiles(mainComp, onlySelectedLayers, subFolderPath, customName, isCocos) {
            var _this = _super.call(this, mainComp, subFolderPath, customName) || this;
            _this.idNumber = 0;
            _this.nameDir = {};
            _this.imageLayers = [];
            _this.isCocos = isCocos;
            _this.allFrames = Math.round(_this.compObj.workAreaDuration * _this.compObj.frameRate);
            _this.validLayerInfos = ValidLayerUtils.getJsonSubValidLayerInfo(_this.mainComp, _this.compObj.frameRate, onlySelectedLayers);
            if (_this.validLayerInfos.length > 0) {
                _this.initLayerObjRecurve(_this.validLayerInfos, _this.compObj.workAreaStart, _this.compObj.workAreaEnd);
            }
            return _this;
        }
        ExportJsonFiles.prototype.initLayerObjRecurve = function (validLayerInfos, workAreaStart, workAreaEnd) {
            for (var _i = 0, validLayerInfos_4 = validLayerInfos; _i < validLayerInfos_4.length; _i++) {
                var validLayerInfo = validLayerInfos_4[_i];
                var layerObj = new AEObject.JsonLayerObj(validLayerInfo.layer, workAreaStart, workAreaEnd, this.compObj.frameDuration);
                layerObj.loopInfo = validLayerInfo.markerLoopInfo;
                while (true) {
                    var nodeName = "".concat(layerObj.name, "_").concat(Utils.prefixZeroToInteger(this.idNumber, 3));
                    if (!(nodeName in this.nameDir)) {
                        this.nameDir[nodeName] = layerObj.index;
                        layerObj.nodeName = nodeName;
                        break;
                    }
                    this.idNumber += 1;
                }
                validLayerInfo.layerObj = layerObj;
                if (validLayerInfo.subLayers) {
                    var subWorkAreaStart = workAreaStart;
                    var subWorkAreaEnd = workAreaEnd;
                    if (validLayerInfo.isSubComp) {
                        subWorkAreaStart = subWorkAreaStart - validLayerInfo.layer.startTime;
                        subWorkAreaEnd = subWorkAreaEnd - validLayerInfo.layer.startTime;
                        if (subWorkAreaEnd < 0) {
                            continue;
                        }
                    }
                    this.initLayerObjRecurve(validLayerInfo.subLayers, subWorkAreaStart, subWorkAreaEnd);
                }
            }
        };
        ExportJsonFiles.prototype.exportFiles = function (exportPath, name) {
            if (this.customName.length == 0) {
                this.customName = name;
            }
            var path;
            if (this.subFolderPath.length > 0) {
                path = exportPath + '/' + this.subFolderPath;
                Utils.createFolder(path);
            }
            else {
                path = exportPath;
            }
            var pingYinName = Utils.convertNameToNormal(this.customName);
            path = "".concat(path, "/").concat(pingYinName);
            if (new File(path + '.json').exists) {
                throw new Error(Utils.err(520, "\u6587\u4EF6\u540D\u8F6C\u62FC\u97F3\u540E\u51FA\u73B0\u540C\u540D\u6587\u4EF6\uFF0C\u4FEE\u6539\u5176\u4E2D\u4E00\u4E2A\u5408\u6210\u56FE\u5C42\uFF1A".concat(name)));
            }
            var jsonObj = {
                width: this.compObj.compWidth,
                height: this.compObj.compHeight,
                rate: this.compObj.frameRate,
                duration: this.compObj.workAreaDuration,
                events: AEUtils.getEventsInfo(this.compObj.workAreaStart, this.compObj.frameDuration)
            };
            var exportedImageLayerObj = {};
            var imageDic = {};
            var offsetX = 0;
            var offsetY = 0;
            if (this.isCocos) {
                offsetY = this.compObj.compHeight;
            }
            this.constructDataRecurve(this.validLayerInfos, path, jsonObj, exportedImageLayerObj, imageDic, offsetX, offsetY, -1, -1, 0);
            Utils.saveStringToFile(path + '.json', JSON.stringify(jsonObj));
            if ('' in imageDic) {
                delete imageDic[''];
            }
            Utils.saveStringToFile(path + '_map.json', JSON.stringify(imageDic));
        };
        ExportJsonFiles.prototype.constructDataRecurve = function (validLayerInfos, path, jsonObj, exportedImageLayerObj, imageDic, offsetX, offsetY, loopStartFrame, loopEndFrame, loopCount) {
            for (var i = validLayerInfos.length - 1; i >= 0; i--) {
                var validLayerInfo = validLayerInfos[i];
                if (validLayerInfo.layerObj) {
                    var layerObj = validLayerInfo.layerObj;
                    if (AEUtils.isValidLayerExportAsImage(validLayerInfo)) {
                        var key = Utils.getKeyOfExportedImageLayerObj(layerObj.layer.source, validLayerInfo.markerSpriteInfo);
                        if (key in exportedImageLayerObj) {
                            var imageLayerObj = exportedImageLayerObj[key];
                            layerObj.spriteImages = imageLayerObj.spriteImages;
                        }
                        else {
                            layerObj.initSpriteImages(this.compObj.frameRate);
                            if (layerObj.spriteImages) {
                                this.imageLayers.push(layerObj);
                                exportedImageLayerObj[key] = layerObj;
                            }
                        }
                    }
                    var subJsonObj = layerObj.collectJsonData(offsetX, offsetY, this.isCocos);
                    layerObj.changeAndCollectImageInfo(subJsonObj['frames'], imageDic);
                    var newLoopStartFrame = loopStartFrame;
                    var newLoopEndFrame = loopEndFrame;
                    var newLoopCount = loopCount;
                    if (layerObj.loopInfo) {
                        newLoopStartFrame = layerObj.loopStartFrame;
                        newLoopEndFrame = layerObj.loopEndFrame < 0 ? this.allFrames : layerObj.loopEndFrame;
                        newLoopCount = layerObj.loopCount;
                    }
                    if (newLoopStartFrame >= 0) {
                        this.dealWithJsonLoopInfo(subJsonObj['frames'], newLoopStartFrame, newLoopEndFrame, newLoopCount);
                    }
                    if (jsonObj.layers == undefined) {
                        jsonObj.layers = [subJsonObj];
                    }
                    else {
                        jsonObj.layers.push(subJsonObj);
                    }
                    if (validLayerInfo.subLayers) {
                        var anchorPoint = layerObj.frameData.getAnchorPointAtTime(layerObj.layer.inPoint);
                        var subOffsetX = -anchorPoint[0];
                        var subOffsetY = -anchorPoint[1];
                        if (this.isCocos) {
                            subOffsetY = anchorPoint[1];
                        }
                        if (!validLayerInfo.isSubComp) {
                            newLoopStartFrame = loopStartFrame;
                            newLoopEndFrame = loopEndFrame;
                            newLoopCount = loopCount;
                        }
                        this.constructDataRecurve(validLayerInfo.subLayers, path, subJsonObj, exportedImageLayerObj, imageDic, subOffsetX, subOffsetY, newLoopStartFrame, newLoopEndFrame, newLoopCount);
                    }
                }
            }
        };
        ExportJsonFiles.prototype.exportMp4 = function (exportPath) {
            AEUtils.saveMp4(this.mainComp, "".concat(exportPath, "/").concat(this.customName, ".mp4"));
        };
        ExportJsonFiles.prototype.dealWithJsonLoopInfo = function (framesInfo, loopStartFrame, loopEndFrame, loopCount) {
            var currentFrameInfo = this.copyFrameInfo(framesInfo[0]);
            for (var i = 1; i <= loopEndFrame; i++) {
                if (i < loopStartFrame) {
                    if (i in framesInfo) {
                        var frameInfo = framesInfo[i];
                        for (var key in frameInfo) {
                            currentFrameInfo[key] = frameInfo[key];
                        }
                    }
                }
                else if (i == loopStartFrame) {
                    framesInfo[i] = this.copyFrameInfo(currentFrameInfo);
                }
                else if (i >= loopStartFrame + loopCount) {
                    var index = i - loopCount;
                    if (index in framesInfo) {
                        framesInfo[i] = this.copyFrameInfo(framesInfo[index]);
                    }
                    else {
                        delete framesInfo[i];
                    }
                }
            }
            var nextFrameIndex = loopEndFrame + 1;
            if (nextFrameIndex < this.allFrames) {
                if (nextFrameIndex in framesInfo) {
                    framesInfo[nextFrameIndex]['visible'] = false;
                }
                else {
                    framesInfo[nextFrameIndex] = {
                        visible: false
                    };
                }
            }
        };
        ExportJsonFiles.prototype.copyFrameInfo = function (frameInfo) {
            var newFrameInfo = {};
            for (var key in frameInfo) {
                newFrameInfo[key] = frameInfo[key];
            }
            return newFrameInfo;
        };
        return ExportJsonFiles;
    }(AEObject.ExportFiles));
    AEObject.ExportJsonFiles = ExportJsonFiles;
})(AEObject || (AEObject = {}));
var AEObject;
(function (AEObject) {
    var PropertyName = Types.PropertyName;
    var round = Utils.round;
    var FrameData = (function () {
        function FrameData(layer) {
            this.layer = layer;
            this.inPoint = Math.min(layer.inPoint, layer.outPoint);
            this.outPoint = Math.max(layer.inPoint, layer.outPoint);
        }
        FrameData.prototype.getAllValueAtTime = function (time) {
            return {
                time: time,
                anchor: this.getAnchorPointAtTime(time),
                position: this.getPositionAtTime(time),
                rotation: this.getRotationAtTime(time),
                scale: this.getScaleAtTime(time),
                opacity: this.getOpacityAtTime(time),
                visible: this.isVisibleAtTime(time)
            };
        };
        FrameData.prototype.getTimeListFromSimpleFrameValue = function (keyPropertyFrameValues) {
            var timeList = [];
            if (keyPropertyFrameValues) {
                for (var propertyName in keyPropertyFrameValues) {
                    var keyFrameValues = keyPropertyFrameValues[propertyName];
                    for (var i = 0; i < keyFrameValues.length; i++) {
                        var keyFrameValue = keyFrameValues[i];
                        timeList.push(keyFrameValue.time);
                    }
                }
                if (timeList.length > 0) {
                    timeList = timeList.sort(function (a, b) { return a - b; });
                    var newTimeList = [timeList[0]];
                    for (var i = 1; i < timeList.length; i++) {
                        if (newTimeList[newTimeList.length - 1] != timeList[i]) {
                            newTimeList.push(timeList[i]);
                        }
                    }
                    timeList = newTimeList;
                }
            }
            return timeList;
        };
        FrameData.prototype.copySimpleFrameValue = function (simpleFrameValue) {
            return {
                time: simpleFrameValue.time,
                value: simpleFrameValue.value,
                key: simpleFrameValue.key,
                bezier: simpleFrameValue.bezier,
                duration: simpleFrameValue.duration
            };
        };
        FrameData.prototype.getKeyPropertyFrameValues = function (startTime, endTime) {
            var simpleFrameValues = {};
            var allKeyPropertyFrameValues = this.getAllKeyPropertyFrameValues();
            for (var key in allKeyPropertyFrameValues) {
                var keyFrameValues = allKeyPropertyFrameValues[key];
                var newKeyFrameValues = [];
                for (var i = 0; i < keyFrameValues.length; i++) {
                    var keyFrameValue = keyFrameValues[i];
                    if (round(keyFrameValue.time, 6) >= round(startTime, 6) &&
                        round(keyFrameValue.time, 6) <= round(endTime, 6)) {
                        newKeyFrameValues.push(this.copySimpleFrameValue(keyFrameValue));
                    }
                }
                if (newKeyFrameValues.length == 0 || round(newKeyFrameValues[0].time, 6) > round(startTime, 6)) {
                    for (var i = keyFrameValues.length - 1; i >= 0; i--) {
                        if (round(keyFrameValues[i].time, 6) < round(startTime, 6)) {
                            newKeyFrameValues.unshift(this.copySimpleFrameValue(keyFrameValues[i]));
                            break;
                        }
                    }
                }
                if (newKeyFrameValues.length > 0 &&
                    round(newKeyFrameValues[newKeyFrameValues.length - 1].time, 6) < round(endTime, 6)) {
                    for (var i = 0; i < keyFrameValues.length; i++) {
                        if (round(keyFrameValues[i].time, 6) > round(endTime, 6)) {
                            newKeyFrameValues.push(this.copySimpleFrameValue(keyFrameValues[i]));
                            break;
                        }
                    }
                }
                if (key == PropertyName.Opacity && newKeyFrameValues.length > 0) {
                    var lastIndex = newKeyFrameValues.length - 1;
                    var last = newKeyFrameValues[lastIndex];
                    if (round(last.time, 6) < round(endTime, 6) &&
                        last.value &&
                        last.value.length > 0 &&
                        last.value[0] <= 0.01 &&
                        this.getOpacityAtTime(endTime) <= 0.01) {
                        last.bezier = [0, 0, 1, 1];
                        last.duration = endTime - last.time;
                        newKeyFrameValues.push({
                            time: endTime,
                            value: [last.value[0]],
                            key: -1,
                            bezier: [0, 0, 1, 1],
                            duration: 0
                        });
                    }
                }
                if (newKeyFrameValues.length >= 2) {
                    simpleFrameValues[key] = newKeyFrameValues;
                }
            }
            return simpleFrameValues;
        };
        FrameData.prototype.correctKeyPropertyFrameValues = function (simpleFrameValues, startTime, endTime) {
            for (var key in simpleFrameValues) {
                var keyFrameValues = simpleFrameValues[key];
                if (round(keyFrameValues[0].time, 6) < round(startTime, 6)) {
                    // Bug21\uFF1A\u9996\u5E27\u65E9\u4E8E\u6709\u6548\u533A\u57DF\u8D77\u70B9\uFF08startTime\uFF09\u65F6\u7EDF\u4E00\u88C1\u526A\u5230 startTime\uFF08\u503C\u53D6 startTime \u5904\u63D2\u503C\uFF09\uFF0C
                    // \u4E0D\u518D\u533A\u5206\u7EBF\u6027/\u975E\u7EBF\u6027\u2014\u2014\u533A\u57DF\u5916\u5173\u952E\u5E27\u672C\u6765\u5C31\u4E0D\u663E\u793A\uFF0C\u88C1\u526A\u4E0E AE \u89C6\u89C9\u4E00\u81F4\uFF08\u539F\u975E\u7EBF\u6027\u5206\u652F\u62A5\u9519\u8FC7\u4E8E\u4E25\u683C\uFF09\u3002
                    keyFrameValues[0].time = startTime;
                    keyFrameValues[0].duration = keyFrameValues[1].time - startTime;
                    keyFrameValues[0].value = this.correctPropertyValue(key, this.getValueAtTime(key, startTime));
                }
                if (round(keyFrameValues[keyFrameValues.length - 1].time, 6) > round(endTime, 6)) {
                    // Bug21\uFF1A\u672B\u5E27\u665A\u4E8E\u6709\u6548\u533A\u57DF\u7EC8\u70B9\uFF08endTime\uFF09\u65F6\u7EDF\u4E00\u88C1\u526A\u5230 endTime\uFF08\u503C\u53D6 endTime \u5904\u63D2\u503C\uFF09\uFF0C
                    // \u4E0D\u518D\u533A\u5206\u7EBF\u6027/\u975E\u7EBF\u6027\u2014\u2014AE \u5141\u8BB8\u5173\u952E\u5E27\u8D85\u51FA\u56FE\u5C42\u51FA\u70B9/\u5408\u6210\u65F6\u957F\uFF0C\u5BFC\u51FA\u6309\u5DE5\u4F5C\u533A/\u51FA\u70B9\u622A\u65AD\u5373\u53EF\uFF08\u539F\u975E\u7EBF\u6027\u5206\u652F\u62A5\u9519\u8FC7\u4E8E\u4E25\u683C\uFF09\u3002
                    keyFrameValues[keyFrameValues.length - 1].time = endTime;
                    keyFrameValues[keyFrameValues.length - 1].duration =
                        endTime - keyFrameValues[keyFrameValues.length - 2].time;
                    keyFrameValues[keyFrameValues.length - 1].value = this.correctPropertyValue(key, this.getValueAtTime(key, endTime));
                }
            }
        };
        FrameData.prototype.getKeyPropertyName = function (startTime, endTime) {
            var keyPropertyFrameValues = this.getKeyPropertyFrameValues(startTime, endTime);
            var keyPropertyNames = [];
            for (var keyPropertyFrameValuesKey in keyPropertyFrameValues) {
                keyPropertyNames.push(keyPropertyFrameValuesKey);
            }
            return keyPropertyNames;
        };
        FrameData.prototype.getValueAtTimeAfterCorrect = function (propertyName, time) {
            var value = this.getValueAtTime(propertyName, time);
            return this.correctPropertyValue(propertyName, value);
        };
        FrameData.prototype.getValueAtTime = function (propertyName, time) {
            switch (propertyName) {
                case PropertyName.Position:
                    return AEUtils.convertIntoNumberArray(this.layer.position.valueAtTime(time, false));
                case PropertyName.XRotation:
                    return AEUtils.convertIntoNumberArray(this.layer.xRotation.valueAtTime(time, false));
                case PropertyName.YRotation:
                    return AEUtils.convertIntoNumberArray(this.layer.yRotation.valueAtTime(time, false));
                case PropertyName.ZRotation:
                    return AEUtils.convertIntoNumberArray((this.layer.threeDLayer ? this.layer.zRotation : this.layer.rotation).valueAtTime(time, false));
                case PropertyName.Scale:
                    return AEUtils.convertIntoNumberArray(this.layer.scale.valueAtTime(time, false));
                case PropertyName.Opacity:
                    return AEUtils.convertIntoNumberArray(this.layer.opacity.valueAtTime(time, false));
                case PropertyName.AnchorPoint:
                    return AEUtils.convertIntoNumberArray(this.layer.anchorPoint.valueAtTime(time, false));
                default:
                    return [];
            }
        };
        FrameData.prototype.getAnchorPointAtTime = function (time) {
            var anchorPoint = this.layer.anchorPoint.valueAtTime(time, false);
            return this.correctPropertyValue(PropertyName.AnchorPoint, AEUtils.convertIntoNumberArray(anchorPoint));
        };
        FrameData.prototype.getPositionAtTime = function (time) {
            var position = this.layer.position.valueAtTime(time, false);
            return this.correctPropertyValue(PropertyName.Position, AEUtils.convertIntoNumberArray(position));
        };
        FrameData.prototype.getRotationAtTime = function (time) {
            if (this.layer.threeDLayer) {
                return [
                    Utils.round(this.layer.xRotation.valueAtTime(time, false), 2),
                    Utils.round(this.layer.yRotation.valueAtTime(time, false), 2),
                    Utils.round(this.layer.zRotation.valueAtTime(time, false), 2)
                ];
            }
            else {
                return [Utils.round(this.layer.rotation.valueAtTime(time, false), 2)];
            }
        };
        FrameData.prototype.getScaleAtTime = function (time) {
            var scale = this.layer.scale.valueAtTime(time, false);
            return this.correctPropertyValue(PropertyName.Scale, AEUtils.convertIntoNumberArray(scale));
        };
        FrameData.prototype.getOpacityAtTime = function (time) {
            return Utils.round(this.layer.opacity.valueAtTime(time, false) / 100, 2);
        };
        FrameData.prototype.correctPropertyValue = function (propertyName, value) {
            switch (propertyName) {
                case PropertyName.Position:
                case PropertyName.AnchorPoint:
                    return [Utils.round(value[0], 2), Utils.round(value[1], 2), Utils.round(value[2], 2)];
                case PropertyName.XRotation:
                case PropertyName.YRotation:
                case PropertyName.ZRotation:
                    return [Utils.round(value[0], 2)];
                case PropertyName.Scale:
                    return [Utils.round(value[0] / 100, 4), Utils.round(value[1] / 100, 4), Utils.round(value[2] / 100, 4)];
                case PropertyName.Opacity:
                    return [Utils.round(value[0] / 100, 2)];
                default:
                    return value;
            }
        };
        FrameData.prototype.isVisibleAtTime = function (time) {
            return this.inPoint - time <= 0.01 && this.outPoint - time > 0.01;
        };
        FrameData.prototype.getAllKeyPropertyFrameValues = function () {
            if (this.allKeySimpleFrameValue)
                return this.allKeySimpleFrameValue;
            this.allKeySimpleFrameValue = {};
            var frameValues = this.getPropertySimpleFrameValue(this.layer.position);
            if (frameValues.length > 1) {
                this.allKeySimpleFrameValue[PropertyName.Position] = frameValues;
            }
            if (this.layer.threeDLayer) {
                frameValues = this.getPropertySimpleFrameValue(this.layer.xRotation);
                if (frameValues.length > 1) {
                    this.allKeySimpleFrameValue[PropertyName.XRotation] = frameValues;
                }
                frameValues = this.getPropertySimpleFrameValue(this.layer.yRotation);
                if (frameValues.length > 1) {
                    this.allKeySimpleFrameValue[PropertyName.YRotation] = frameValues;
                }
                frameValues = this.getPropertySimpleFrameValue(this.layer.zRotation);
                if (frameValues.length > 1) {
                    this.allKeySimpleFrameValue[PropertyName.ZRotation] = frameValues;
                }
            }
            else {
                frameValues = this.getPropertySimpleFrameValue(this.layer.rotation);
                if (frameValues.length > 1) {
                    this.allKeySimpleFrameValue[PropertyName.ZRotation] = frameValues;
                }
            }
            frameValues = this.getPropertySimpleFrameValue(this.layer.scale);
            if (frameValues.length > 1) {
                this.allKeySimpleFrameValue[PropertyName.Scale] = frameValues;
            }
            frameValues = this.getPropertySimpleFrameValue(this.layer.opacity);
            if (frameValues.length > 1) {
                this.allKeySimpleFrameValue[PropertyName.Opacity] = frameValues;
            }
            for (var key in this.allKeySimpleFrameValue) {
                var keyFrameValues = this.allKeySimpleFrameValue[key];
                for (var i = 0; i < keyFrameValues.length; i++) {
                    keyFrameValues[i].value = this.correctPropertyValue(key, keyFrameValues[i].value);
                }
            }
            return this.allKeySimpleFrameValue;
        };
        FrameData.prototype.getPropertySimpleFrameValue = function (prop) {
            var keyFrameValues = [];
            for (var key = 1; key <= prop.numKeys; key++) {
                keyFrameValues.push({
                    time: prop.keyTime(key),
                    value: AEUtils.convertIntoNumberArray(prop.keyValue(key)),
                    key: key,
                    bezier: [0, 0, 1, 1],
                    duration: 0
                });
            }
            keyFrameValues = keyFrameValues.sort(function (kfv1, kfv2) {
                return kfv1.time - kfv2.time;
            });
            for (var i = 0; i < keyFrameValues.length - 1; i++) {
                var startKey = keyFrameValues[i].key;
                var endKey = keyFrameValues[i + 1].key;
                var startVal = keyFrameValues[i].value;
                var endVal = keyFrameValues[i + 1].value;
                var duration = keyFrameValues[i + 1].time - keyFrameValues[i].time;
                var x1 = 5, y1 = 5, x2 = 5, y2 = 5;
                if (prop.keyOutInterpolationType(startKey) == KeyframeInterpolationType.LINEAR &&
                    prop.keyInInterpolationType(endKey) == KeyframeInterpolationType.LINEAR) {
                    x1 = 0;
                    y1 = 0;
                    x2 = 1;
                    y2 = 1;
                }
                else if (prop.keyOutInterpolationType(startKey) == KeyframeInterpolationType.HOLD) {
                    x1 = 0;
                    y1 = 0;
                    x2 = 0;
                    y2 = 0;
                }
                else {
                    var change = 0;
                    if (startVal.length == 1) {
                        if (isNaN(endVal[0])) {
                            change = 1;
                        }
                        else {
                            change = endVal[0] - startVal[0];
                        }
                    }
                    else {
                        if (prop.matchName.split('Size').length > 1 || prop.matchName.split('Scale').length > 1) {
                            change = endVal[0] - startVal[0];
                        }
                        else {
                            change = Math.sqrt(Math.pow(endVal[0] - startVal[0], 2) + Math.pow(endVal[1] - startVal[1], 2));
                        }
                    }
                    var startOutEase = prop.keyOutTemporalEase(startKey)[0];
                    var endInEase = prop.keyInTemporalEase(endKey)[0];
                    var keyOutSpeed = startOutEase.speed;
                    var keyInSpeed = endInEase.speed;
                    x1 = startOutEase.influence / 100;
                    y1 = keyOutSpeed * x1 * (duration / (change || 0.0000000001));
                    x2 = 1 - endInEase.influence / 100;
                    y2 = 1 + keyInSpeed * (x2 - 1) * (duration / (change || 0.0000000001));
                    if (prop.keyOutInterpolationType(startKey) == KeyframeInterpolationType.LINEAR) {
                        x1 = 0.17;
                        y1 = 0.17;
                    }
                    else if (prop.keyInInterpolationType(endKey) == KeyframeInterpolationType.LINEAR) {
                        x2 = 0.83;
                        y2 = 0.83;
                    }
                }
                keyFrameValues[i].bezier = [Utils.round(x1, 2), Utils.round(y1, 2), Utils.round(x2, 2), Utils.round(y2, 2)];
                keyFrameValues[i].duration = duration;
            }
            return keyFrameValues;
        };
        return FrameData;
    }());
    AEObject.FrameData = FrameData;
})(AEObject || (AEObject = {}));
var ValidLayerUtils;
(function (ValidLayerUtils) {
    function getJsonSubValidLayerInfo(comp, rate, onlySelectedLayers) {
        if (comp.frameRate != rate) {
            comp.frameRate = rate;
        }
        var validLayers = getValidLayers(comp, onlySelectedLayers);
        correctLayers(validLayers);
        for (var i = validLayers.length - 1; i >= 0; i--) {
            var layer = validLayers[i];
            if (layer.threeDLayer) {
                AEUtils.throwLayerError(layer, "\u5F00\u542F\u4E863D\u56FE\u5C42\uFF0C\u4F46\u5C0F\u6E38\u620F\u4E0D\u652F\u6301");
            }
            if (layer.isTrackMatte) {
                AEUtils.throwLayerError(layer, '为遮罩图层，小游戏暂不支持');
            }
            if (layer.hasTrackMatte) {
                AEUtils.throwLayerError(layer, '带有遮罩图层，小游戏暂不支持');
            }
            // 注意：JSON 路径保留原始校验（numKeys==0 才报错）——JSON 的循环动画标记（Loop:Start/End）
            // 是合法用法，素材图层带 Loop 标记不构成错误，不能与 HTML 路径的 Sprite 校验混为一谈。
            if (layer.source instanceof FootageItem && layer.source.duration > 0 && layer.marker.numKeys == 0) {
                AEUtils.throwLayerError(layer, '需要添加截图标记');
            }
        }
        var allSubValidLayerInfos = getAllSubValidLayerInfo(validLayers, true);
        for (var _i = 0, allSubValidLayerInfos_1 = allSubValidLayerInfos; _i < allSubValidLayerInfos_1.length; _i++) {
            var subValidLayerInfo = allSubValidLayerInfos_1[_i];
            if (subValidLayerInfo.markerSpriteInfo == undefined && subValidLayerInfo.layer.source instanceof CompItem) {
                subValidLayerInfo.isSubComp = true;
                checkSubComp(subValidLayerInfo.layer);
                subValidLayerInfo.subLayers = getJsonSubValidLayerInfo(subValidLayerInfo.layer.source, rate, false);
            }
        }
        return constructParentChildStructure(allSubValidLayerInfos);
    }
    ValidLayerUtils.getJsonSubValidLayerInfo = getJsonSubValidLayerInfo;
    // 会被递归展开成子树的预合成：无 Sprite 标记的合成图层。
    // 打了截图/静帧标记的合成按图片/雪碧图导出（不递归），因此不算预合成。
    function isRecursedSubComp(layer) {
        return layer.source instanceof CompItem && AEUtils.getMarkerSpriteInfo(layer) == undefined;
    }
    // 图层自己的遮罩层（AE23+ 用 trackMatteLayer 显式指向，旧版本回退到正上方图层）。
    function getOwnMatteLayer(layer) {
        if (!layer.hasTrackMatte) {
            return null;
        }
        return layer.trackMatteLayer || (layer.comp ? layer.comp.layer(layer.index - 1) : null);
    }
    function getHtmlSubValidLayerInfo(comp, rate, onlySelectedLayers, onlyCSS, matteIndependent) {
        if (onlyCSS === void 0) { onlyCSS = true; }
        if (matteIndependent === void 0) { matteIndependent = false; }
        var validLayers = getValidLayers(comp, onlySelectedLayers);
        correctLayers(validLayers);
        for (var i = validLayers.length - 1; i >= 0; i--) {
            var layer = validLayers[i];
            if (layer.threeDLayer) {
                if (!onlyCSS) {
                    AEUtils.throwLayerError(layer, '开启了3D图层，不支持JS动画导出');
                }
                else if (layer.isTrackMatte || layer.hasTrackMatte) {
                    AEUtils.throwLayerError(layer, '开启了3D图层，不支持遮罩图层导出');
                }
                else {
                    // 方向属性的"是否真的用了"必须带容差判定，不能用精确 != 0。
                    // 实测案例（AE 内读到的真实值）：合成「传说卡牌翻牌 2」的图层 reuse_正面 3，
                    //   threeD = true、X/Y/Z 旋转全为 0，而 orientation.value = [1.40334185970698e-14, 0, 0]
                    //   —— 这是 AE 给 3D 图层留下的浮点残差，界面上根本没有方向属性值。
                    // 原判定 `orientationAtZero[0] != 0` 把 1.4e-14 当成"用了方向"，直接拒绝导出（误报）。
                    // 容差取 1e-6 度：远低于任何可见角度（也远高于 1e-14 量级残差），
                    // 而界面上一旦真的设过角度，值至少是这个量级的成千上万倍。
                    var ORI_EPS = 0.000001;
                    var oriProp = layer.orientation;
                    var oriUsed = false;
                    // 采样点：time 0（原行为）+ 所有关键帧时刻。
                    // 取 valueAtTime(t, false) 的**表达式求值后**结果，因此方向属性挂了表达式也能被识别。
                    var oriTimes = [0];
                    if (oriProp.numKeys > 0) {
                        for (var ok = 1; ok <= oriProp.numKeys; ok++) {
                            oriTimes.push(oriProp.keyTime(ok));
                        }
                    }
                    for (var ot = 0; ot < oriTimes.length; ot++) {
                        var ov = oriProp.valueAtTime(oriTimes[ot], false);
                        if (Math.abs(ov[0]) > ORI_EPS || Math.abs(ov[1]) > ORI_EPS || Math.abs(ov[2]) > ORI_EPS) {
                            oriUsed = true;
                            break;
                        }
                    }
                    if (oriUsed) {
                        AEUtils.throwLayerError(layer, '使用了方向属性，暂不支持，请使用X轴、Y轴、Z轴代替');
                    }
                }
            }
            if (layer.isTrackMatte) {
                if (onlyCSS) {
                }
                else {
                    AEUtils.throwLayerError(layer, '为遮罩图层，不支持JS动画导出');
                }
            }
            if (layer.hasTrackMatte) {
                if (onlyCSS) {
                    if (layer.trackMatteType != TrackMatteType.NO_TRACK_MATTE && layer.trackMatteType != TrackMatteType.ALPHA) {
                        AEUtils.throwLayerError(layer, '的遮罩类型设置错误，只支持Alpha遮罩');
                    }
                    // 遮罩层通过 trackMatteLayer 直接查（AE23+ 支持一遮罩被多图层共享），不再依赖数组相邻位置：
                    // 多图层共享同一遮罩层时，数组里遮罩层只插入一份，用 index-1 推断会把相邻的被遮罩层误认为遮罩层。
                    var matteLayer = layer.trackMatteLayer || (layer.comp ? layer.comp.layer(layer.index - 1) : null);
                    if (matteLayer && matteLayer instanceof AVLayer) {
                        if (matteIndependent) {
                            // 链式遮罩（遮罩层自身又被另一层遮罩）在遮罩独立模式下内层遮罩会被静默丢弃 → 明确报错。
                            if (matteLayer.hasTrackMatte) {
                                AEUtils.throwLayerError(layer, '的遮罩层自身还带有遮罩（链式遮罩），"遮罩独立动画"暂不支持，请先解除遮罩层的遮罩、或保持默认导出');
                            }
                            // 遮罩独立动画模式：不再要求（也不再利用）"被遮罩层父级指向遮罩层"——AE 的轨道遮罩本不传递变换，
                            // 强制父子会让被遮罩层继承遮罩层变换，动画就已经偏离设计意图（这正是本模式要修的问题）。
                            // 父级恰为遮罩层时忽略该父级（constructParentChildStructure 跳过嵌套 → 不继承变换）；
                            // 父级为其它图层则报错：静态包裹层结构下无法同时表达"外部父级变换 + 静态包裹"。
                            if (layer.parent && layer.parent != matteLayer) {
                                AEUtils.throwLayerError(layer, '在"遮罩独立动画"模式下不能有父级（除遮罩层本身），请先解除其父级');
                            }
                            if (matteLayer.parent) {
                                AEUtils.throwLayerError(matteLayer, '为遮罩层，在"遮罩独立动画"模式下不能有父级，请先解除其父级');
                            }
                            if (isRecursedSubComp(layer)) {
                                AEUtils.throwLayerError(layer, '为被遮罩层且是预合成，"遮罩独立动画"模式暂不支持，请先打截图/静帧标记');
                            }
                            if (isRecursedSubComp(matteLayer)) {
                                AEUtils.throwLayerError(matteLayer, '为遮罩层且是预合成，"遮罩独立动画"模式暂不支持，请先打截图/静帧标记');
                            }
                        }
                        else if (layer.parent != matteLayer) {
                            AEUtils.throwLayerError(layer, '父节点必须指向遮罩层');
                        }
                    }
                    else {
                        AEUtils.throwLayerError(layer, '缺少遮罩图层');
                    }
                }
                else {
                    AEUtils.throwLayerError(layer, '为遮罩图层，不支持JS动画导出');
                }
            }
            // 遮罩独立动画：遮罩层不再输出为 DOM 节点，因此"父级是遮罩层、但自己并不被该遮罩层遮罩"的图层无处挂靠
            //（原模式靠代理链绕开 mask 泄漏，本模式没有嵌套也就没有代理链）。
            if (matteIndependent && layer.parent) {
                var parentIsMatte = false;
                try {
                    parentIsMatte = (layer.parent.isTrackMatte === true);
                }
                catch (eParentMatte) {
                    parentIsMatte = false;
                }
                if (parentIsMatte && layer.parent != getOwnMatteLayer(layer)) {
                    AEUtils.throwLayerError(layer, '的父图层是遮罩层，"遮罩独立动画"模式下遮罩层不再输出为节点，请先解除该父级');
                }
            }
            // 审查修复：同 getJsonSubValidLayerInfo——带非 Sprite 标记的素材图层必须报错，不能静默导出为空图层。
            if (layer.source instanceof FootageItem && layer.source.duration > 0 && AEUtils.getMarkerSpriteInfo(layer) == undefined) {
                AEUtils.throwLayerError(layer, '需要添加截图标记(Sprite:)，导出为雪碧图；仅 Loop/空标记不算截图标记');
            }
        }
        var allSubValidLayerInfos = getAllSubValidLayerInfo(validLayers, false);
        if (matteIndependent) {
            // 被遮罩层的父级若正是自己的遮罩层，标记为忽略父级：constructParentChildStructure 不再把它嵌进遮罩层，
            // 因此也不再继承遮罩层的变换（AE 轨道遮罩本就不传递变换）。仅本模式下设置，JSON/小游戏路径不受影响。
            for (var mi = 0; mi < allSubValidLayerInfos.length; mi++) {
                var mInfo = allSubValidLayerInfos[mi];
                if (mInfo.trackMatteSub && mInfo.layer.parent && mInfo.layer.parent == mInfo.trackMatteSub.layer) {
                    mInfo.ignoreParent = true;
                }
            }
        }
        for (var _i = 0, allSubValidLayerInfos_2 = allSubValidLayerInfos; _i < allSubValidLayerInfos_2.length; _i++) {
            var subValidLayerInfo = allSubValidLayerInfos_2[_i];
            if (subValidLayerInfo.markerSpriteInfo == undefined && subValidLayerInfo.layer.source instanceof CompItem) {
                subValidLayerInfo.isSubComp = true;
                checkSubComp(subValidLayerInfo.layer);
                subValidLayerInfo.subLayers = getHtmlSubValidLayerInfo(subValidLayerInfo.layer.source, subValidLayerInfo.layer.source.frameRate, false, onlyCSS, matteIndependent);
            }
        }
        // z 序穿插检测（Bug14）：被遮罩层/代理链夹在其他图层之间时，DOM 嵌套绘制顺序 ≠ AE 时间轴顺序，需要 z-index 修正。
        // 检测规则与旧"紧邻下方"检查一致（从面板相邻的下一图层沿 parent 链能否走到自己的父图层），但只标记、不再报错。
        // 标记挂在返回数组上，ExportHtmlFiles 据此决定是否为整棵导出树输出 z-index（无穿插的普通工程零字节变化）。
        var zOrderNeedsFix = false;
        if (allSubValidLayerInfos.length > 0) {
            var subByIndexForZ = {};
            for (var zi = 0; zi < allSubValidLayerInfos.length; zi++) {
                subByIndexForZ[allSubValidLayerInfos[zi].layer.index] = allSubValidLayerInfos[zi];
            }
            for (var zi = 0; zi < allSubValidLayerInfos.length; zi++) {
                var zInfo = allSubValidLayerInfos[zi];
                if (zInfo.layer.parent) {
                    var zNext = zi < allSubValidLayerInfos.length - 1 ? allSubValidLayerInfos[zi + 1] : null;
                    while (zNext != null && zNext.layer != zInfo.layer.parent) {
                        zNext = zNext.layer.parent ? subByIndexForZ[zNext.layer.parent.index] : null;
                    }
                    if (zNext == null || zNext.layer != zInfo.layer.parent) {
                        zOrderNeedsFix = true;
                        break;
                    }
                }
            }
        }
        var zResult = constructParentChildStructure(allSubValidLayerInfos);
        zResult.zOrderNeedsFix = zOrderNeedsFix;
        return zResult;
    }
    ValidLayerUtils.getHtmlSubValidLayerInfo = getHtmlSubValidLayerInfo;
    function checkSubComp(layer) {
        if (layer.outPoint < layer.inPoint || layer.stretch != 100) {
            AEUtils.throwLayerError(layer, '为子合成，不支持使用时间相关的高级功能');
        }
    }
    function getValidLayers(comp, onlySelectedLayers) {
        var tempValidLayers = [];
        if (onlySelectedLayers) {
            var selectedLayers = comp.selectedLayers.sort(function (a, b) {
                return a.index - b.index;
            });
            for (var _i = 0, selectedLayers_1 = selectedLayers; _i < selectedLayers_1.length; _i++) {
                var layer = selectedLayers_1[_i];
                if (layer.enabled) {
                    tempValidLayers.push(layer);
                }
                else {
                    AEUtils.throwLayerError(layer, '不可见，如果要导出请设置为可见');
                }
            }
        }
        else {
            for (var i = 1; i <= comp.numLayers; i++) {
                var subLayer = comp.layer(i);
                if (subLayer.enabled) {
                    tempValidLayers.push(subLayer);
                }
            }
        }
        var validLayers = [];
        for (var _a = 0, tempValidLayers_1 = tempValidLayers; _a < tempValidLayers_1.length; _a++) {
            var validLayer = tempValidLayers_1[_a];
            if (validLayer instanceof AVLayer) {
                validLayers.push(validLayer);
            }
            else {
                throwInvalidTypeLayerError(validLayer);
            }
        }
        for (var i = 0; i < validLayers.length; i++) {
            var layer = validLayers[i];
            if (layer.source == null && !layer.nullLayer) {
                // Bug19：文字图层（ADBE Text Layer）/形状图层（ADBE Vector Layer）的 source 天然为 null（AE 行为），
                // 引擎无文字/矢量内容导出通道；素材丢失（未链接）的图层 source 同样为 null。原代码在 getLayerName
                // 访问 source.name 抛 "TypeError: null 不是对象"，改为按类型明确报错。空对象（nullLayer）跳过（引擎支持作为父级空节点）。
                if (layer.matchName == "ADBE Text Layer") {
                    AEUtils.throwLayerError(layer, '为文字图层，暂不支持导出，请先转成图片/预渲染后再导出');
                }
                else if (layer.matchName == "ADBE Vector Layer") {
                    AEUtils.throwLayerError(layer, '为形状图层，暂不支持导出，请先转成图片/预渲染后再导出');
                }
                else {
                    AEUtils.throwLayerError(layer, '的素材丢失或未链接，无法导出，请先重新链接该素材');
                }
            }
            if (layer.parent) {
                var layerParent = layer.parent;
                if (!Utils.isInArray(layerParent, validLayers)) {
                    if ('isTrackMatte' in layerParent && layerParent.isTrackMatte) {
                        AEUtils.throwLayerError(layer, '的父图层不能为遮罩图层');
                    }
                    else {
                        if (onlySelectedLayers) {
                            AEUtils.throwLayerError(layer, '的父图层没有被选中一并导出');
                        }
                        else {
                            AEUtils.throwLayerError(layer, '的父图层需要设为可见');
                        }
                    }
                }
                // （已移除"父图层必须紧邻其所有子图层"的检查，见 Bug13：树构建 constructParentChildStructure 按 layer.parent
                //  指针嵌套、遮罩配对按 trackMatteLayer 显式映射、遮罩代理链按父链构建，均不依赖图层在时间轴上的相邻位置，
                //  父级穿插在任意位置（乱放）都能正确导出。）
            }
        }
        if (Number(app.version.slice(0, 2)) > 22) {
            for (var i = validLayers.length - 1; i >= 0; i--) {
                var validLayer = validLayers[i];
                if (validLayer.hasTrackMatte && validLayer.trackMatteLayer) {
                    var matteLayer = validLayer.trackMatteLayer;
                    if (matteLayer instanceof AVLayer) {
                        if (matteLayer.hasTrackMatte) {
                            AEUtils.throwLayerError(matteLayer, '本身为遮罩图层，不支持再拥有遮罩');
                        }
                        else if (!Utils.isInArray(matteLayer, validLayers)) {
                            // 多个图层可共享同一遮罩层（AE 23+ trackMatteLayer 支持多对一）：遮罩层已在导出列表时不再重复插入，
                            // 否则同一遮罩层会出现多份副本，导致后续配对（getAllSubValidLayerInfo）错位。
                            validLayers.splice(i, 0, matteLayer);
                        }
                    }
                    else {
                        throwInvalidTypeLayerError(validLayer);
                    }
                }
            }
        }
        else {
            for (var i = validLayers.length - 1; i >= 0; i--) {
                var validLayer = validLayers[i];
                if (validLayer.hasTrackMatte) {
                    var matteLayer = comp.layer(validLayer.index - 1);
                    if (matteLayer instanceof AVLayer) {
                        if (matteLayer.hasTrackMatte) {
                            AEUtils.throwLayerError(matteLayer, '本身为遮罩图层，不支持再拥有遮罩');
                        }
                        else if (!Utils.isInArray(matteLayer, validLayers)) {
                            // 与 AE23+ 分支同理：遮罩层已在导出列表时不再重复插入，避免多份副本导致配对错位。
                            validLayers.splice(i, 0, matteLayer);
                        }
                    }
                    else {
                        throwInvalidTypeLayerError(validLayer);
                    }
                }
            }
        }
        return validLayers;
    }
    function throwInvalidTypeLayerError(layer) {
        AEUtils.throwLayerError(layer, '的类型不被支持，只支持合成、图片、视频和空对象，如真需要，可以将该图层用合成包起来再打上截图标记');
    }
    function correctLayers(layers) {
        for (var i = 0; i < layers.length; i++) {
            var layer = layers[i];
            if (layer.nullLayer) {
                if (layer.opacity.numKeys == 0 && layer.opacity.value != 100) {
                    layer.opacity.setValue(100);
                }
            }
            else if (layer.source instanceof CompItem) {
                var compItem = layer.source;
                if (compItem.width % 2 == 1) {
                    compItem.width += 1;
                }
                if (compItem.height % 2 == 1) {
                    compItem.height += 1;
                }
            }
        }
    }
    function getAllSubValidLayerInfo(validLayers, isJson) {
        var subLayerInfos = [];
        for (var i = validLayers.length - 1; i >= 0; i--) {
            var layer = validLayers[i];
            var markerSpriteInfo = AEUtils.getMarkerSpriteInfo(layer);
            var subLayerInfo = {
                layer: layer,
                isSubComp: false,
                isTrackMatte: false,
                markerSpriteInfo: markerSpriteInfo
            };
            if (layer.hasTrackMatte) {
                // 不再按数组相邻位置标记遮罩：多图层共享同一遮罩层时，"紧邻上方"是被遮罩层而非遮罩层，会错位
                // （每个被遮罩层把下方相邻的被遮罩层误标为遮罩，导出的 CSS 变成 mask-image 而不可见）。
                // 遮罩配对统一在下方用 trackMatteLayer 显式映射完成；i-- 也不再需要（getValidLayers 已去重，遮罩层只有一份）。
            }
            if (isJson) {
                var markerLoopInfo = AEUtils.getMarkerLoopInfo(layer);
                if (markerLoopInfo) {
                    subLayerInfo.markerLoopInfo = markerLoopInfo;
                }
            }
            subLayerInfos.push(subLayerInfo);
        }
        // 遮罩配对：被遮罩图层用 trackMatteLayer 直接找到自己的遮罩层并标记（AE23+ 原生支持一遮罩被多个图层共享），
        // 旧版本（无 trackMatteLayer 属性）回退到 index-1（遮罩层位于被遮罩图层正上方，经典布局）。
        var subByIndex = {};
        for (var k = 0; k < subLayerInfos.length; k++) {
            subByIndex[subLayerInfos[k].layer.index] = subLayerInfos[k];
        }
        for (var k = 0; k < subLayerInfos.length; k++) {
            var matteInfo = subLayerInfos[k];
            if (matteInfo.layer.hasTrackMatte) {
                var matteLayer = matteInfo.layer.trackMatteLayer || (matteInfo.layer.comp ? matteInfo.layer.comp.layer(matteInfo.layer.index - 1) : null);
                if (matteLayer && subByIndex[matteLayer.index]) {
                    subByIndex[matteLayer.index].isTrackMatte = true;
                    matteInfo.trackMatteSub = subByIndex[matteLayer.index];
                }
            }
        }
        return subLayerInfos.reverse();
    }
    function constructParentChildStructure(validLayerInfos) {
        for (var i = validLayerInfos.length - 1; i >= 0; i--) {
            // 遮罩独立动画模式下被遮罩层的"父级=遮罩层"被忽略：不嵌套 → 不继承遮罩层变换（见 getHtmlSubValidLayerInfo）。
            if (validLayerInfos[i].ignoreParent) {
                continue;
            }
            var parentLayer = validLayerInfos[i].layer.parent;
            if (parentLayer) {
                for (var _i = 0, validLayerInfos_5 = validLayerInfos; _i < validLayerInfos_5.length; _i++) {
                    var validLayerInfo = validLayerInfos_5[_i];
                    if (validLayerInfo.layer == parentLayer) {
                        if (validLayerInfo.isSubComp) {
                            AEUtils.throwLayerError(parentLayer, "\u5373\u662F\u5408\u6210\u53C8\u662F\u7236\u7EA7\uFF0C\u4E0D\u652F\u6301\u5BFC\u51FA\uFF0C\u53EA\u80FD\u4E8C\u8005\u9009\u4E00");
                        }
                        if (validLayerInfo.subLayers == undefined) {
                            validLayerInfo.subLayers = [validLayerInfos[i]];
                        }
                        else {
                            validLayerInfo.subLayers.splice(0, 0, validLayerInfos[i]);
                        }
                    }
                }
            }
        }
        var newValidLayerInfo = [];
        for (var _a = 0, validLayerInfos_6 = validLayerInfos; _a < validLayerInfos_6.length; _a++) {
            var validLayerInfo = validLayerInfos_6[_a];
            // ignoreParent（遮罩独立动画：父级=遮罩层被忽略）的图层没有被嵌套到任何父节点下，
            // 必须按根节点收集，否则会从导出树里整体消失（旧工程的被遮罩层 parent 都指向遮罩层，会全中）。
            if (!validLayerInfo.layer.parent || validLayerInfo.ignoreParent) {
                newValidLayerInfo.push(validLayerInfo);
            }
        }
        return newValidLayerInfo;
    }
})(ValidLayerUtils || (ValidLayerUtils = {}));
var AtlasShape = Types.AtlasShape;
var ExportType = Types.ExportType;
var Unit = Types.Unit;
var ExportHtmlFiles = AEObject.ExportHtmlFiles;
var ExportJsonFiles = AEObject.ExportJsonFiles;
var ExportFiles = AEObject.ExportFiles;
var AnimType = Types.AnimType;
var VERSION_STRING = 'v4.6.7';
var hasCheckedVersion = false;
var mainWin;
var versionDialog;
function AETools462_buildUI(thisObj) {
    var container = (thisObj instanceof Panel) ? thisObj : new Window('palette', undefined, undefined, { resizeable: true });
    var winWidgets = createAndShowPluginUI(container, VERSION_STRING);
    setWinWidgets(winWidgets);
    return container;
}
mainWin = AETools462_buildUI(this);
function setWinWidgets(winWidgets) {
    var manualUrl = "https://docs.popo.netease.com/lingxi/57d9ee5b01784d0da95c09d856123272";
    function openURL(url) {
        if ($.os.indexOf("Windows") != -1) {
            system.callSystem('cmd /c start "" "' + url + '"');
        }
        else {
            system.callSystem('open "' + url + '"');
        }
    }
    function showHelpDialog(title, body, base64Css) {
        var dlg = new Window("dialog", title);
        dlg.orientation = "column";
        dlg.alignChildren = ["fill", "top"];
        dlg.spacing = 6;
        dlg.margins = 10;
        var helpText = dlg.add("statictext", undefined, body);
        helpText.alignment = ["fill", "top"];
        helpText.preferredSize = [320, 86];
        var presetBase64 = (typeof helpDialogImagePresetByTitle !== 'undefined' && helpDialogImagePresetByTitle) ? helpDialogImagePresetByTitle[title] : '';
        var imageCss = base64Css && base64Css.length > 0 ? base64Css : (presetBase64 || '');
        function extractBase64(css) {
            if (!css)
                return null;
            var dataIndex = css.indexOf('data:');
            if (dataIndex < 0)
                return null;
            var base64Index = css.indexOf('base64,', dataIndex);
            if (base64Index < 0)
                return null;
            var mimeEnd = css.indexOf(';', dataIndex);
            var mime = mimeEnd > dataIndex ? css.substring(dataIndex + 5, mimeEnd) : '';
            var data = css.substring(base64Index + 7);
            data = data.replace(/["')\s;]+/g, '');
            return { mime: mime, data: data };
        }
        function decodeBase64ToBinary(base64Data) {
            var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            var clean = String(base64Data || "").replace(/[^A-Za-z0-9\+\/=]/g, "");
            var output = "";
            var i = 0;
            while (i < clean.length) {
                var enc1 = chars.indexOf(clean.charAt(i++));
                var enc2 = chars.indexOf(clean.charAt(i++));
                var enc3Char = clean.charAt(i++);
                var enc4Char = clean.charAt(i++);
                var enc3 = enc3Char === "=" ? 64 : chars.indexOf(enc3Char);
                var enc4 = enc4Char === "=" ? 64 : chars.indexOf(enc4Char);
                if (enc1 < 0 || enc2 < 0 || enc3 < 0 || enc4 < 0) {
                    continue;
                }
                var chr1 = (enc1 << 2) | (enc2 >> 4);
                var chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
                var chr3 = ((enc3 & 3) << 6) | enc4;
                output += String.fromCharCode(chr1);
                if (enc3 !== 64) {
                    output += String.fromCharCode(chr2);
                }
                if (enc4 !== 64) {
                    output += String.fromCharCode(chr3);
                }
            }
            return output;
        }
        function createTempImageFile(info) {
            try {
                if (info.mime && info.mime.indexOf('svg') >= 0) {
                    return null;
                }
                var ext = 'png';
                var bytes = decodeBase64ToBinary(info.data);
                var imageFolder = new Folder(Folder.temp.fsName + "/AEToolHelpImages");
                if (!imageFolder.exists) {
                    imageFolder.create();
                }
                var tempFile = new File(imageFolder.fsName + "/aetool_help_" + new Date().getTime() + "." + ext);
                tempFile.encoding = "BINARY";
                if (tempFile.open("w")) {
                    tempFile.write(bytes);
                    tempFile.close();
                    return tempFile;
                }
            }
            catch (e) { }
            return null;
        }
        var base64Info = extractBase64(imageCss);
        var imageFile = base64Info ? createTempImageFile(base64Info) : null;
        if (imageFile) {
            var imgHolder = dlg.add("image", undefined, ScriptUI.newImage(imageFile));
            imgHolder.alignment = ["center", "top"];
            imgHolder.preferredSize = [300, 136];
        }
        else {
            var emptyHolder = dlg.add("statictext", undefined, "抱一丝 暂时无图片示意~");
            emptyHolder.alignment = ["center", "top"];
        }
        var linkBtn = dlg.add("button", undefined, "更多详情点击前往手册");
        linkBtn.onClick = function () { openURL(manualUrl); };
        var closeBtn = dlg.add("button", undefined, "关闭");
        closeBtn.onClick = function () { dlg.close(); };
        dlg.show();
    }
    function setHelpFixed(btn) {
        if (!btn)
            return;
        btn.preferredSize = [20, 20];
        btn.minimumSize = [20, 20];
        btn.maximumSize = [20, 20];
    }
    setHelpFixed(winWidgets.btnHalfCompHelp);
    setHelpFixed(winWidgets.btnHalfCompHelpNewbie);
    setHelpFixed(winWidgets.btnCropDurationHelp);
    setHelpFixed(winWidgets.btnCropDurationHelpNewbie);
    setHelpFixed(winWidgets.btnSpriteMarkerHelp);
    setHelpFixed(winWidgets.btnSpriteMarkerHelpNewbie);
    setHelpFixed(winWidgets.btnNoBrainHelp);
    setHelpFixed(winWidgets.btnNoBrainHelpNewbie);
    setHelpFixed(winWidgets.btnCanvasHelp);
    setHelpFixed(winWidgets.btnCanvasHelpNewbie);
    setHelpFixed(winWidgets.webSettingHelp);
    setHelpFixed(winWidgets.webSettingHelpNewbie);
    setHelpFixed(winWidgets.btnExportHelp);
    setHelpFixed(winWidgets.btnExportHelpNewbie);
    setHelpFixed(winWidgets.btnFrameNumHelp);
    setHelpFixed(winWidgets.panelProjectToolHelp);
    setHelpFixed(winWidgets.panelMemoryToolHelp);
    setHelpFixed(winWidgets.panel3Help);
    setHelpFixed(winWidgets.panel4Help);
    setHelpFixed(winWidgets.extraPanelHelp);
    setHelpFixed(winWidgets.sitePanelHelp);
    setHelpFixed(winWidgets.atlasPanelHelp);
    setHelpFixed(winWidgets.panelUnifiedRenameHelp);
    setHelpFixed(winWidgets.panelPrecompToolHelp);
    setHelpFixed(winWidgets.panelParentToolsHelp);
    setHelpFixed(winWidgets.panelQuickToolHelp);
    setHelpFixed(winWidgets.panelAnchorHelperHelp);
    setHelpFixed(winWidgets.btnSpriteCropMarkHelpNewbie);
    setHelpFixed(winWidgets.btnTimelineCropHelpNewbie);
    winWidgets.addMarkerButton.onClick = function () {
        var frameNums = winWidgets.frameNum.text.split('-');
        var newFrameNums = [];
        for (var _i = 0, frameNums_2 = frameNums; _i < frameNums_2.length; _i++) {
            var frameNum = frameNums_2[_i];
            var num = parseInt(frameNum);
            if (isNaN(num)) {
                alert(Utils.err(530, '只允许输入-作为间隔符号，其他只能是数字'));
                return;
            }
            else if (num == 0) {
                alert(Utils.err(531, '帧数不能为0'));
                return;
            }
            else {
                newFrameNums.push(num);
            }
        }
        var imageNum = newFrameNums.join('-');
        try {
            var layers = AEUtils.getSelectedLayersFromCompound();
            if (layers.length == 0) {
                alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
                return;
            }
            for (var i = 0; i < layers.length; i++) {
                AEUtils.addMarker(app.project.activeItem.time, layers[i], "Sprite:".concat(imageNum, ";").concat(winWidgets.loopSprite.value));
            }
        }
        catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    };
    winWidgets.removeMarkerButton.onClick = function () {
        try {
            var layers = AEUtils.getSelectedLayersFromCompound();
            for (var i = 0; i < layers.length; i++) {
                AEUtils.removeAllMarkers(layers[i], true);
            }
        }
        catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    };
    winWidgets.addMarkerUseEmptyMarkersButton.onClick = function () {
        addMarkerUseEmptyMarkers(false, winWidgets.loopSprite.value);
    };
    winWidgets.addMarkerUseNoEmptyMarkersButton.onClick = function () {
        addMarkerUseEmptyMarkers(true, winWidgets.loopSprite.value);
    };
    winWidgets.spriteMarkerButton.onClick = function () {
        try {
            var layers = AEUtils.getSelectedLayersFromCompound();
            if (layers.length == 0) {
                alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
                return;
            }
            var comp = app.project.activeItem;
            if (!(comp && comp instanceof CompItem)) {
                alert(Utils.err(536, '请打开一个合成'));
                return;
            }
            var fps = comp.frameRate;
            var frameDur = 1 / fps;
            var start = comp.workAreaStart;
            var end = start + comp.workAreaDuration;
            var cur = comp.time;
            var useCurrent = !!winWidgets.spriteFromCurrentCheck.value;
            if (useCurrent && (cur < start || cur >= end)) {
                alert(Utils.err(537, 'bro，当前位置需要在工作区时间轴以内哦'));
                return;
            }
            var loopFlag = !!winWidgets.quickLoopSprite.value ? 'true' : 'false';
            for (var i = 0; i < layers.length; i++) {
                var l = layers[i];
                var markTime = useCurrent ? cur : start;
                if (!useCurrent && l.inPoint > start && l.inPoint < end) {
                    markTime = l.inPoint;
                }
                var s = markTime;
                var eStart = s;
                var eEnd = end;
                var li = l.inPoint;
                var lo = l.outPoint;
                if (li != null) eStart = Math.max(eStart, li);
                if (lo != null) eEnd = Math.min(eEnd, lo);
                var eStartF = Math.round(eStart / frameDur);
                var eEndF = Math.round(eEnd / frameDur);
                var frames = Math.max(0, eEndF - eStartF);
                if (!!winWidgets.spritePlusOneCheck.value) { frames = frames + 1; }
                var msg = 'Sprite:' + frames + ';' + loopFlag;
                AEUtils.addMarker(markTime, l, msg);
            }
        }
        catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    };
    winWidgets.simpleAddMarkerButton.onClick = function () {
        try {
            var layers = AEUtils.getSelectedLayersFromCompound();
            if (layers.length == 0) {
                alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
                return;
            }
            var comp = app.project.activeItem;
            if (!(comp && comp instanceof CompItem)) {
                alert(Utils.err(536, '请打开一个合成'));
                return;
            }
            var t = comp.time;
            for (var i = 0; i < layers.length; i++) {
                try {
                    var myMarker = new MarkerValue('');
                    layers[i].marker.setValueAtTime(t, myMarker);
                }
                catch (e2) { }
            }
        }
        catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    };
    winWidgets.noBrainMarkerButton.onClick = function () {
        try {
            var layers = AEUtils.getSelectedLayersFromCompound();
            if (layers.length == 0) {
                alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
                return;
            }
            var comp = app.project.activeItem;
            if (!(comp && comp instanceof CompItem)) {
                alert(Utils.err(536, '请打开一个合成'));
                return;
            }
            var useFirst = !!winWidgets.noBrainFirstCheck.value;
            var useCurrent = !!winWidgets.noBrainCurrentCheck.value;
            var anyNonPrecompSelected = false;
            for (var i = 0; i < layers.length; i++) {
                var l0 = layers[i];
                if (!(l0 && l0.source && l0.source instanceof CompItem)) { anyNonPrecompSelected = true; }
            }
            if (useFirst || useCurrent) {
                app.beginUndoGroup('快速标记静帧');
                for (var i = 0; i < layers.length; i++) {
                    var l = layers[i];
                    if (!(l && l.source && l.source instanceof CompItem)) {
                        continue;
                    }
                    var markTime = useCurrent ? comp.time : l.inPoint;
                    try {
                        var mk = l.property('Marker') || l.property('ADBE Marker');
                        if (mk) {
                            var nk = mk.numKeys || 0;
                            for (var z = nk; z >= 1; z--) { try { mk.removeKey(z); } catch (e3) {} }
                            mk.setValueAtTime(markTime, new MarkerValue('Sprite:1;false'));
                        }
                    } catch (e2) {}
                }
                app.endUndoGroup();
            } else {
                var start = comp.workAreaStart;
                var end = start + comp.workAreaDuration;
                var anyLeft = false;
                var anyRight = false;
                app.beginUndoGroup('快速标记合成为静帧');
                for (var i = 0; i < layers.length; i++) {
                    var l = layers[i];
                    if (!(l && l.source && l.source instanceof CompItem)) {
                        continue;
                    }
                    var li = l.inPoint;
                    var lo = l.outPoint;
                    var markTime = null;
                    if (li >= start && li < end) {
                        markTime = li;
                    } else if (li < start && lo > start) {
                        markTime = start;
                    } else if (li >= end) {
                        anyRight = true;
                    } else if (lo <= start) {
                        anyLeft = true;
                    }
                    if (markTime != null) {
                        try {
                            var mk = l.property('Marker') || l.property('ADBE Marker');
                            if (mk) {
                                var nk = mk.numKeys || 0;
                                for (var z = nk; z >= 1; z--) { try { mk.removeKey(z); } catch (e3) {} }
                                mk.setValueAtTime(markTime, new MarkerValue('Sprite:1;false'));
                            }
                        } catch (e2) {}
                    }
                }
                app.endUndoGroup();
                if (anyLeft && anyRight) { alert(Utils.err(541, '部分图层在工作区外（左右），无法打标')); }
                else if (anyRight) { alert(Utils.err(542, '部分图层在工作区右侧，无法打标')); }
                else if (anyLeft) { alert(Utils.err(543, '部分图层在工作区左侧，无法打标')); }
            }
            if (anyNonPrecompSelected) {
                alert(Utils.err(544, 'bro，非预合成无需打标即可导出（形状层和文字层除外，需要你手动预合成再打标）'));
            }
        } catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    };
    winWidgets.webRadio.onClick = function () {
        winWidgets.webSettingPanel.enabled = true;
    };
    winWidgets.cocosRadio.onClick = function () {
        winWidgets.webSettingPanel.enabled = false;
    };
    winWidgets.canvasRadio.onClick = function () {
        winWidgets.webSettingPanel.enabled = false;
    };
    function syncMainFromNewbie() {
        if (!winWidgets.webRadioNewbie)
            return;
        if (winWidgets.webRadioNewbie.value) {
            winWidgets.webRadio.value = true;
            winWidgets.cocosRadio.value = false;
            winWidgets.canvasRadio.value = false;
            if (winWidgets.webRadio.onClick)
                winWidgets.webRadio.onClick();
        }
        else if (winWidgets.cocosRadioNewbie.value) {
            winWidgets.webRadio.value = false;
            winWidgets.cocosRadio.value = true;
            winWidgets.canvasRadio.value = false;
            if (winWidgets.cocosRadio.onClick)
                winWidgets.cocosRadio.onClick();
        }
        else if (winWidgets.canvasRadioNewbie.value) {
            winWidgets.webRadio.value = false;
            winWidgets.cocosRadio.value = false;
            winWidgets.canvasRadio.value = true;
            if (winWidgets.canvasRadio.onClick)
                winWidgets.canvasRadio.onClick();
        }
        if (winWidgets.cssAnimNewbie && winWidgets.cssAnimNewbie.value) {
            winWidgets.cssAnim.value = true;
            winWidgets.easeAnim.value = false;
            winWidgets.frameAnim.value = false;
            if (winWidgets.cssAnim.onClick)
                winWidgets.cssAnim.onClick();
        }
        else if (winWidgets.easeAnimNewbie && winWidgets.easeAnimNewbie.value) {
            winWidgets.cssAnim.value = false;
            winWidgets.easeAnim.value = true;
            winWidgets.frameAnim.value = false;
            if (winWidgets.easeAnim.onClick)
                winWidgets.easeAnim.onClick();
        }
        else if (winWidgets.frameAnimNewbie && winWidgets.frameAnimNewbie.value) {
            winWidgets.cssAnim.value = false;
            winWidgets.easeAnim.value = false;
            winWidgets.frameAnim.value = true;
            if (winWidgets.frameAnim.onClick)
                winWidgets.frameAnim.onClick();
        }
        if (winWidgets.pxRadioNewbie && winWidgets.pxRadioNewbie.value) {
            winWidgets.pxRadio.value = true;
            winWidgets.remRadio.value = false;
            winWidgets.rpxRadio.value = false;
            winWidgets.allRadio.value = false;
        }
        else if (winWidgets.remRadioNewbie && winWidgets.remRadioNewbie.value) {
            winWidgets.pxRadio.value = false;
            winWidgets.remRadio.value = true;
            winWidgets.rpxRadio.value = false;
            winWidgets.allRadio.value = false;
        }
        else if (winWidgets.rpxRadioNewbie && winWidgets.rpxRadioNewbie.value) {
            winWidgets.pxRadio.value = false;
            winWidgets.remRadio.value = false;
            winWidgets.rpxRadio.value = true;
            winWidgets.allRadio.value = false;
        }
        else if (winWidgets.allRadioNewbie && winWidgets.allRadioNewbie.value) {
            winWidgets.pxRadio.value = false;
            winWidgets.remRadio.value = false;
            winWidgets.rpxRadio.value = false;
            winWidgets.allRadio.value = true;
        }
        if (winWidgets.enterCheckNewbie) {
            winWidgets.enterCheck.value = winWidgets.enterCheckNewbie.value;
        }
    if (winWidgets.loopCheckNewbie) {
            winWidgets.loopCheck.value = winWidgets.loopCheckNewbie.value;
        }
        if (winWidgets.standardPixelCheckNewbie) {
            winWidgets.standardPixelCheck.value = winWidgets.standardPixelCheckNewbie.value;
        }
        if (winWidgets.halfPixelCheckNewbie) {
            winWidgets.halfPixelCheck.value = winWidgets.halfPixelCheckNewbie.value;
        }
        if (winWidgets.quickLoopSpriteNewbie) {
            winWidgets.quickLoopSprite.value = winWidgets.quickLoopSpriteNewbie.value;
        }
        if (winWidgets.spriteFromCurrentCheckNewbie) {
            winWidgets.spriteFromCurrentCheck.value = winWidgets.spriteFromCurrentCheckNewbie.value;
        }
        if (winWidgets.spritePlusOneCheckNewbie) {
            winWidgets.spritePlusOneCheck.value = winWidgets.spritePlusOneCheckNewbie.value;
        }
        if (winWidgets.noBrainFirstCheckNewbie) {
            winWidgets.noBrainFirstCheck.value = winWidgets.noBrainFirstCheckNewbie.value;
        }
        if (winWidgets.noBrainCurrentCheckNewbie) {
            winWidgets.noBrainCurrentCheck.value = winWidgets.noBrainCurrentCheckNewbie.value;
        }
        if (winWidgets.autoNoBrainMarkCheckNewbie) {
            winWidgets.autoNoBrainMarkCheck.value = winWidgets.autoNoBrainMarkCheckNewbie.value;
        }
    }
    winWidgets.addJsonStartLoopButton.onClick = function () {
        addJsonLoopMarkerButton(true);
    };
    winWidgets.addJsonEndLoopButton.onClick = function () {
        addJsonLoopMarkerButton(false);
    };
    winWidgets.cssAnim.onClick = function () {
        winWidgets.loopCheck.enabled = true;
        winWidgets.pxRadio.value = false;
        winWidgets.remRadio.value = false;
        winWidgets.allRadio.value = true;
        winWidgets.rpxRadio.enabled = true;
        winWidgets.rpxRadio.value = false;
    };
    winWidgets.easeAnim.onClick = function () {
        winWidgets.loopCheck.enabled = false;
        winWidgets.pxRadio.value = true;
        winWidgets.remRadio.value = false;
        winWidgets.allRadio.value = false;
        winWidgets.rpxRadio.value = false;
        winWidgets.rpxRadio.enabled = false;
    };
    winWidgets.frameAnim.onClick = function () {
        winWidgets.loopCheck.enabled = true;
        winWidgets.rpxRadio.enabled = true;
    };
    winWidgets.standardPixelCheck.onClick = function () {
        if (winWidgets.standardPixelCheck.value) { winWidgets.halfPixelCheck.value = false; }
    };
    winWidgets.halfPixelCheck.onClick = function () {
        if (winWidgets.halfPixelCheck.value) { winWidgets.standardPixelCheck.value = false; }
    };
    // 遮罩独立动画两个模式互斥（同 0.75倍/0.5倍 的处理）。
    if (winWidgets.matteIndepCheck) {
        winWidgets.matteIndepCheck.onClick = function () {
            if (winWidgets.matteIndepCheck.value) { winWidgets.matteSvgCheck.value = false; }
        };
    }
    if (winWidgets.matteSvgCheck) {
        winWidgets.matteSvgCheck.onClick = function () {
            if (winWidgets.matteSvgCheck.value) { winWidgets.matteIndepCheck.value = false; }
        };
    }
    winWidgets.scaleHalfToImageButton.onClick = scaleHalfToImage;
    winWidgets.scaleHalfToCompoundButton.onClick = scaleHalfToCompound;
    if (winWidgets.webRadioNewbie) {
        winWidgets.webRadioNewbie.onClick = function () { winWidgets.webSettingPanelNewbie.enabled = true; syncMainFromNewbie(); };
        winWidgets.cocosRadioNewbie.onClick = function () { winWidgets.webSettingPanelNewbie.enabled = false; syncMainFromNewbie(); };
        winWidgets.canvasRadioNewbie.onClick = function () { winWidgets.webSettingPanelNewbie.enabled = false; syncMainFromNewbie(); };
        winWidgets.cssAnimNewbie.onClick = function () {
            winWidgets.loopCheckNewbie.enabled = true;
            winWidgets.pxRadioNewbie.value = false;
            winWidgets.remRadioNewbie.value = false;
            winWidgets.allRadioNewbie.value = true;
            winWidgets.rpxRadioNewbie.enabled = true;
            winWidgets.rpxRadioNewbie.value = false;
            syncMainFromNewbie();
        };
        winWidgets.easeAnimNewbie.onClick = function () {
            winWidgets.loopCheckNewbie.enabled = false;
            winWidgets.pxRadioNewbie.value = true;
            winWidgets.remRadioNewbie.value = false;
            winWidgets.allRadioNewbie.value = false;
            winWidgets.rpxRadioNewbie.value = false;
            winWidgets.rpxRadioNewbie.enabled = false;
            syncMainFromNewbie();
        };
        winWidgets.frameAnimNewbie.onClick = function () {
            winWidgets.loopCheckNewbie.enabled = true;
            winWidgets.rpxRadioNewbie.enabled = true;
            syncMainFromNewbie();
        };
        winWidgets.standardPixelCheckNewbie.onClick = function () {
            if (winWidgets.standardPixelCheckNewbie.value) { winWidgets.halfPixelCheckNewbie.value = false; }
            syncMainFromNewbie();
        };
        winWidgets.halfPixelCheckNewbie.onClick = function () {
            if (winWidgets.halfPixelCheckNewbie.value) { winWidgets.standardPixelCheckNewbie.value = false; }
            syncMainFromNewbie();
        };
        winWidgets.enterCheckNewbie.onClick = function () { syncMainFromNewbie(); };
        winWidgets.loopCheckNewbie.onClick = function () { syncMainFromNewbie(); };
        if (winWidgets.onceCheckNewbie) {
            winWidgets.onceCheckNewbie.onClick = function () {
                winWidgets.loopCheckNewbie.value = !winWidgets.onceCheckNewbie.value;
                syncMainFromNewbie();
            };
        }
        winWidgets.pxRadioNewbie.onClick = function () { syncMainFromNewbie(); };
        winWidgets.remRadioNewbie.onClick = function () { syncMainFromNewbie(); };
        winWidgets.rpxRadioNewbie.onClick = function () { syncMainFromNewbie(); };
        winWidgets.allRadioNewbie.onClick = function () { syncMainFromNewbie(); };
        winWidgets.scaleHalfToImageButtonNewbie.onClick = scaleHalfToImage;
        winWidgets.scaleHalfToCompoundButtonNewbie.onClick = scaleHalfToCompound;
        if (winWidgets.btnAutoCropNewbie) {
            winWidgets.btnAutoCropNewbie.onClick = function () { runAutoCrop(1); };
        }
        if (winWidgets.btnCropDurationNewbie) {
            winWidgets.btnCropDurationNewbie.onClick = function () { runAutoCrop(2); };
        }
        if (winWidgets.btnMaskCropNewbie) {
            winWidgets.btnMaskCropNewbie.onClick = function () { runAutoCrop(3); };
        }
        if (winWidgets.btnAutoCropPreferencesNewbie) {
            winWidgets.btnAutoCropPreferencesNewbie.onClick = function () { runAutoCrop(4); };
        }
        if (winWidgets.btnAnchorCenterNewbie) {
            winWidgets.btnAnchorCenterNewbie.onClick = function () { setAnchorPosition(0.5, 0.5); };
        }
        if (winWidgets.btnTimelineCropNewbie) {
            winWidgets.btnTimelineCropNewbie.onClick = function () { runAutoCrop(2); };
        }
        if (winWidgets.spriteMarkerButtonNewbie) {
            winWidgets.spriteMarkerButtonNewbie.onClick = function () { syncMainFromNewbie(); winWidgets.spriteMarkerButton.onClick(); };
        }
        if (winWidgets.btnSpriteCropMarkNewbie) {
            winWidgets.btnSpriteCropMarkNewbie.onClick = function () {
                if (winWidgets.spriteMarkLoopNewbie) {
                    winWidgets.quickLoopSpriteNewbie.value = winWidgets.spriteMarkLoopNewbie.value;
                }
                if (winWidgets.spriteMarkCurrentNewbie) {
                    winWidgets.spriteFromCurrentCheckNewbie.value = winWidgets.spriteMarkCurrentNewbie.value;
                }
                if (winWidgets.spriteMarkPlusOneNewbie) {
                    winWidgets.spritePlusOneCheckNewbie.value = winWidgets.spriteMarkPlusOneNewbie.value;
                }
                syncMainFromNewbie();
                runAutoCrop(2);
                winWidgets.spriteMarkerButton.onClick();
            };
        }
        if (winWidgets.btnStillCropMarkNewbie) {
            winWidgets.btnStillCropMarkNewbie.onClick = function () {
                if ((winWidgets.spriteMarkLoopNewbie && winWidgets.spriteMarkLoopNewbie.value) || (winWidgets.spriteMarkPlusOneNewbie && winWidgets.spriteMarkPlusOneNewbie.value)) {
                    alert("静态图一键裁切并标记会自动忽略“循环/+1帧”选项。");
                }
                if (winWidgets.spriteMarkCurrentNewbie) {
                    winWidgets.noBrainCurrentCheckNewbie.value = winWidgets.spriteMarkCurrentNewbie.value;
                    winWidgets.noBrainFirstCheckNewbie.value = !winWidgets.spriteMarkCurrentNewbie.value;
                }
                syncMainFromNewbie();
                runAutoCrop(1);
                winWidgets.noBrainMarkerButton.onClick();
            };
        }
        if (winWidgets.btnMarkAnchorCenterNewbie) {
            winWidgets.btnMarkAnchorCenterNewbie.onClick = function () { setAnchorPosition(0.5, 0.5); };
        }
        if (winWidgets.btnSpriteCropMarkHelpNewbie) {
            winWidgets.btnSpriteCropMarkHelpNewbie.onClick = function () { showHelpDialog("序列帧动画一键裁切并标记", "一键执行：时间轴裁切 → 居中 → 精灵图标记。\n用于快速生成序列帧导出标记。"); };
        }
        if (winWidgets.btnTimelineCropHelpNewbie) {
            winWidgets.btnTimelineCropHelpNewbie.onClick = function () { showHelpDialog("合成裁剪", "合成裁剪用于按工作区裁切当前合成。\n同一行的“静态合成裁剪并标记”会在裁切后添加静帧标记。"); };
        }
        winWidgets.noBrainMarkerButtonNewbie.onClick = function () { syncMainFromNewbie(); winWidgets.noBrainMarkerButton.onClick(); };
    }
    winWidgets.addEventMarkerButton.onClick = function () {
        var event = winWidgets.eventName.text;
        if (event.length == 0) {
            alert(Utils.err(545, '请先输入事件名称'));
        }
        else {
            AEUtils.addEventMarker(event);
        }
    };
    winWidgets.removeEventMarkerButton.onClick = AEUtils.removeAllEventMarkers;
    winWidgets.btnPluginRelease.onClick = function () { system.callSystem('C:/Program Files/Internet Explorer/iexplore.exe ' + 'https://docs.popo.netease.com/team/pc/tfweb/pageDetail/ecd421899605426e9194c5021edd57d4'); };
    winWidgets.btnPluginTutorial.onClick = function () { system.callSystem('C:/Program Files/Internet Explorer/iexplore.exe ' + 'https://docs.popo.netease.com/lingxi/57d9ee5b01784d0da95c09d856123272'); };
    winWidgets.btnToolRename.onClick = function () {
        var newName = winWidgets.inputToolRename.text;
        if (!newName || newName.replace(/\s+/g, "") === "") { alert(Utils.err(546, '请输入名称')); return; }
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var item = proj.activeItem;
        if (!(item && item instanceof CompItem)) { alert(Utils.err(551, '请在合成中选中一个图层')); return; }
        var sel = item.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(552, '请先选中一个图层')); return; }
        var auto = !!winWidgets.chkToolRenameAuto.value;
        var doSrc = !!winWidgets.chkToolRenameSrc.value;
        var doLayer = !!winWidgets.chkToolRenameLayer.value;
        if (!doSrc && !doLayer) { alert(Utils.err(553, '请至少勾选一个改名目标')); return; }
        function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
        app.beginUndoGroup('修改名称');
        if (doSrc) {
            var uniques = [];
            for (var i = 0; i < sel.length; i++) {
                var s = sel[i].source;
                if (s && (s instanceof FootageItem || s instanceof CompItem)) {
                    var exists = false;
                    for (var j = 0; j < uniques.length; j++) { if (uniques[j] === s) { exists = true; break; } }
                    if (!exists) uniques.push(s);
                }
            }
            if (uniques.length > 0) {
                var digitsS = Math.max(2, String(uniques.length).length);
                for (var k = 0; k < uniques.length; k++) {
                    var finalNameS = auto ? (newName + '_' + pad(k + 1, digitsS)) : newName;
                    try { uniques[k].name = finalNameS; } catch (e) { }
                }
            }
        }
        if (doLayer) {
            var digitsL = Math.max(2, String(sel.length).length);
            for (var m = 0; m < sel.length; m++) {
                var finalNameL = auto ? (newName + '_' + pad(m + 1, digitsL)) : newName;
                try { sel[m].name = finalNameL; } catch (e) { }
            }
        }
        app.endUndoGroup();
    };
    winWidgets.btnPrecompShape.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(554, '请选中一个形状图层')); return; }
        var layer = sel[0];
        var isShape = (layer.matchName === 'ADBE Vector Layer') || (layer.property('ADBE Root Vectors Group') != null);
        if (!isShape) { alert(Utils.err(555, '请选择形状图层')); return; }
        app.beginUndoGroup('形状图层预合成');
        var in0 = layer.inPoint;
        var out0 = layer.outPoint;
        function record(prop) { var d = { hasKeys: false }; var n = prop ? prop.numKeys : 0; if (n && n > 0) { d.hasKeys = true; d.times = []; d.values = []; d.inTypes = []; d.outTypes = []; d.inEase = []; d.outEase = []; d.inSpatial = []; d.outSpatial = []; for (var i = 1; i <= n; i++) { d.times.push(prop.keyTime(i)); d.values.push(prop.keyValue(i)); try { d.inTypes.push(prop.keyInInterpolationType(i)); d.outTypes.push(prop.keyOutInterpolationType(i)); } catch (e) { d.inTypes.push(null); d.outTypes.push(null); } try { d.inEase.push(prop.keyInTemporalEase(i)); d.outEase.push(prop.keyOutTemporalEase(i)); } catch (e2) { d.inEase.push(null); d.outEase.push(null); } try { d.inSpatial.push(prop.keyInSpatialTangent(i)); d.outSpatial.push(prop.keyOutSpatialTangent(i)); } catch (e3) { d.inSpatial.push(null); d.outSpatial.push(null); } } } else if (prop) { d.value = prop.value; } return d; }
        function apply(prop, data) { if (!prop || !data) return; if (data.hasKeys) { for (var i = 0; i < data.times.length; i++) { var k = prop.addKey(data.times[i]); try { prop.setValueAtKey(k, data.values[i]); } catch (e) { } try { if (data.inTypes[i] && data.outTypes[i]) prop.setInterpolationTypeAtKey(k, data.inTypes[i], data.outTypes[i]); } catch (e2) { } try { if (data.inEase[i] && data.outEase[i]) prop.setTemporalEaseAtKey(k, data.inEase[i], data.outEase[i]); } catch (e3) { } try { if (data.inSpatial[i] && data.outSpatial[i]) prop.setSpatialTangentsAtKey(k, data.inSpatial[i], data.outSpatial[i]); } catch (e4) { } } } else { try { prop.setValue(data.value); } catch (e) { } } }
        function adjustAnchorData(data, dx, dy) { if (!data) return data; if (data.hasKeys) { for (var i = 0; i < data.values.length; i++) { var v = data.values[i]; data.values[i] = [v[0] - dx, v[1] - dy]; } } else { var v2 = data.value; data.value = [v2[0] - dx, v2[1] - dy]; } return data; }
        function clearKeys(prop) { if (!prop) return; var n = prop.numKeys; for (var i = n; i >= 1; i--) { prop.removeKey(i); } }
        function clearLayerKeysAndEffects(l) { var tr = l.property('ADBE Transform Group'); if (tr) { var ap = tr.property('ADBE Anchor Point'); if (ap) clearKeys(ap); var pos = tr.property('ADBE Position'); if (pos) { if (pos.dimensionsSeparated) { var px = tr.property('ADBE Position_0'); var py = tr.property('ADBE Position_1'); if (px) clearKeys(px); if (py) clearKeys(py); } else { clearKeys(pos); } } var sc = tr.property('ADBE Scale'); if (sc) clearKeys(sc); var rot = tr.property('ADBE Rotation'); if (rot) clearKeys(rot); var ori = tr.property('ADBE Orientation'); if (ori) clearKeys(ori); var rx = tr.property('ADBE Rotate X'); if (rx) clearKeys(rx); var ry = tr.property('ADBE Rotate Y'); if (ry) clearKeys(ry); var rz = tr.property('ADBE Rotate Z'); if (rz) clearKeys(rz); var opa = tr.property('ADBE Opacity'); if (opa) clearKeys(opa); } var fx = l.property('ADBE Effect Parade'); if (fx) { for (var i2 = fx.numProperties; i2 >= 1; i2--) { try { fx.property(i2).remove(); } catch (e5) { } } } }
        function clearShapeGroupAnimation(l) { var root = l.property('ADBE Root Vectors Group'); if (!root) return; function walk(g) { var tf = g.property('ADBE Vector Transform Group'); if (tf) { clearKeys(tf.property('ADBE Vector Rotation')); clearKeys(tf.property('ADBE Vector Position')); clearKeys(tf.property('ADBE Vector Anchor')); clearKeys(tf.property('ADBE Vector Scale')); clearKeys(tf.property('ADBE Vector Opacity')); } for (var i = 1; i <= g.numProperties; i++) { var p = g.property(i); if (p && p.matchName === 'ADBE Vector Group') walk(p); } } for (var i3 = 1; i3 <= root.numProperties; i3++) { var p2 = root.property(i3); if (p2 && p2.matchName === 'ADBE Vector Group') walk(p2); } }
        function centerInnerShape(innerLayer, comp2) { var root = innerLayer.property('ADBE Root Vectors Group'); function zeroGroupPos(g) { var tf = g.property('ADBE Vector Transform Group'); if (tf) { var vp = tf.property('ADBE Vector Position'); if (vp) { try { vp.setValue([0, 0]); } catch (e) { } } } for (var i = 1; i <= g.numProperties; i++) { var p = g.property(i); if (p && p.matchName === 'ADBE Vector Group') zeroGroupPos(p); } } if (root) { for (var i4 = 1; i4 <= root.numProperties; i4++) { var p3 = root.property(i4); if (p3 && p3.matchName === 'ADBE Vector Group') zeroGroupPos(p3); } } var rect = null; try { rect = innerLayer.sourceRectAtTime(comp2.time, true, true); } catch (e1) { try { rect = innerLayer.sourceRectAtTime(comp2.time, true); } catch (e2) { try { rect = innerLayer.sourceRectAtTime(comp2.time); } catch (e3) { rect = null; } } } var trIn = innerLayer.property('ADBE Transform Group'); var apIn = trIn ? trIn.property('ADBE Anchor Point') : null; var posIn = trIn ? trIn.property('ADBE Position') : null; if (rect && apIn) { var origAp = apIn.value; var cxAp = rect.left + rect.width / 2; var cyAp = rect.top + rect.height / 2; var aVal = (origAp && origAp.length === 3) ? [cxAp, cyAp, origAp[2]] : [cxAp, cyAp]; try { apIn.setValue(aVal); } catch (e4) { } } var cx = comp2.width / 2, cy = comp2.height / 2; if (posIn) { try { if (posIn.dimensionsSeparated) { var px2 = trIn.property('ADBE Position_0'); var py2 = trIn.property('ADBE Position_1'); var pz = trIn.property('ADBE Position_2'); if (px2) try { px2.setValue(cx); } catch (e6) { } if (py2) try { py2.setValue(cy); } catch (e7) { } } else { var origPos = posIn.value; var pVal = (origPos && origPos.length === 3) ? [cx, cy, origPos[2]] : [cx, cy]; posIn.setValue(pVal); } } catch (e8) { } } }
        function copyProperty(src, dst) { if (!src || !dst) return; var n = src.numKeys; if (n && n > 0) { for (var i = 1; i <= n; i++) { var t = src.keyTime(i); var k = dst.addKey(t); try { dst.setValueAtKey(k, src.keyValue(i)); } catch (e) { } } } else { try { dst.setValue(src.value); } catch (e) { } } }
        function copyEffects(fromLayer, toLayer) { var fromFx = fromLayer.property('ADBE Effect Parade'); var toFx = toLayer.property('ADBE Effect Parade'); if (!(fromFx && toFx)) return; for (var i = 1; i <= fromFx.numProperties; i++) { var eff = fromFx.property(i); var newEff; try { newEff = toFx.addProperty(eff.matchName); } catch (e) { newEff = null; } if (!newEff) continue; try { newEff.name = eff.name; } catch (e2) { } for (var j = 1; j <= eff.numProperties; j++) { var sp = eff.property(j); var dp = newEff.property(j); if (!dp) continue; if (sp.numProperties && sp.numProperties > 0) { for (var k = 1; k <= sp.numProperties; k++) { var sp2 = sp.property(k); var dp2 = dp.property(k); if (dp2) copyProperty(sp2, dp2); } } else { copyProperty(sp, dp); } } } }
        var tr0 = layer.property('ADBE Transform Group');
        var ap0 = tr0.property('ADBE Anchor Point');
        var pos0 = tr0.property('ADBE Position');
        var sc0 = tr0.property('ADBE Scale');
        var rot0 = tr0.property('ADBE Rotation');
        var ori0 = tr0.property('ADBE Orientation');
        var rx0 = tr0.property('ADBE Rotate X');
        var ry0 = tr0.property('ADBE Rotate Y');
        var rz0 = tr0.property('ADBE Rotate Z');
        var opa0 = tr0.property('ADBE Opacity');
        var apData = record(ap0);
        var posSep = pos0 ? pos0.dimensionsSeparated : false;
        var posData = null, posDataX = null, posDataY = null;
        if (posSep) { posDataX = record(tr0.property('ADBE Position_0')); posDataY = record(tr0.property('ADBE Position_1')); } else { posData = record(pos0); }
        var scData = sc0 ? record(sc0) : null;
        var rotData = rot0 ? record(rot0) : null;
        var oriData = ori0 ? record(ori0) : null;
        var rxData = rx0 ? record(rx0) : null;
        var ryData = ry0 ? record(ry0) : null;
        var rzData = rz0 ? record(rz0) : null;
        var opaData = opa0 ? record(opa0) : null;
        var dup = layer.duplicate();
        clearLayerKeysAndEffects(dup);
        clearShapeGroupAnimation(dup);
        var dupIndex = dup.index;
        var newComp;
        try { newComp = comp.layers.precompose([dupIndex], layer.name + '_预合成', true); } catch (e) { app.endUndoGroup(); alert(Utils.err(556, '预合成失败')); return; }
        if (!(newComp && newComp instanceof CompItem)) { app.endUndoGroup(); alert(Utils.err(556, '预合成失败')); return; }
        newComp.pixelAspect = comp.pixelAspect;
        newComp.frameRate = comp.frameRate;
        var outerLayer = comp.layer(dupIndex);
        var innerLayer = newComp.layer(1);
        var rect = null;
        try { rect = innerLayer.sourceRectAtTime(newComp.time, true, true); } catch (e1) { try { rect = innerLayer.sourceRectAtTime(newComp.time, true); } catch (e2) { try { rect = innerLayer.sourceRectAtTime(newComp.time); } catch (e3) { rect = null; } } }
        if (rect) { var w = Math.max(1, Math.ceil(rect.width)); var h = Math.max(1, Math.ceil(rect.height)); var left = rect.left; var top = rect.top; newComp.width = w; newComp.height = h; var pIn = innerLayer.property('ADBE Transform Group').property('ADBE Position'); var vIn = pIn.value; pIn.setValue([vIn[0] - left, vIn[1] - top]); apData = adjustAnchorData(apData, left, top); }
        var trIn = innerLayer.property('ADBE Transform Group');
        clearKeys(trIn.property('ADBE Anchor Point'));
        clearKeys(trIn.property('ADBE Position'));
        clearKeys(trIn.property('ADBE Rotation'));
        clearKeys(trIn.property('ADBE Orientation'));
        clearKeys(trIn.property('ADBE Rotate X'));
        clearKeys(trIn.property('ADBE Rotate Y'));
        clearKeys(trIn.property('ADBE Rotate Z'));
        clearShapeGroupAnimation(innerLayer);
        centerInnerShape(innerLayer, newComp);
        var trOut = outerLayer.property('ADBE Transform Group');
        apply(trOut.property('ADBE Anchor Point'), apData);
        if (posSep) { var posOut = trOut.property('ADBE Position'); if (posOut && posOut.dimensionsSeparated) { apply(trOut.property('ADBE Position_0'), posDataX); apply(trOut.property('ADBE Position_1'), posDataY); } else { var times = []; var seen = {}; if (posDataX && posDataX.hasKeys) { for (var i5 = 0; i5 < posDataX.times.length; i5++) { var t = posDataX.times[i5]; if (!seen[t]) { times.push(t); seen[t] = true; } } } if (posDataY && posDataY.hasKeys) { for (var j2 = 0; j2 < posDataY.times.length; j2++) { var ty = posDataY.times[j2]; if (!seen[ty]) { times.push(ty); seen[ty] = true; } } } times.sort(function (a, b) { return a - b; }); for (var m2 = 0; m2 < times.length; m2++) { var tt = times[m2]; var x = tr0.property('ADBE Position_0').valueAtTime(tt, false); var y = tr0.property('ADBE Position_1').valueAtTime(tt, false); var kk = posOut.addKey(tt); posOut.setValueAtKey(kk, [x, y]); } if ((!posDataX || !posDataX.hasKeys) && (!posDataY || !posDataY.hasKeys)) { posOut.setValue(pos0.value); } } } else { apply(trOut.property('ADBE Position'), posData); }
        if (scData) apply(trOut.property('ADBE Scale'), scData);
        if (rotData) apply(trOut.property('ADBE Rotation'), rotData);
        if (oriData) apply(trOut.property('ADBE Orientation'), oriData);
        if (rxData) apply(trOut.property('ADBE Rotate X'), rxData);
        if (ryData) apply(trOut.property('ADBE Rotate Y'), ryData);
        if (rzData) apply(trOut.property('ADBE Rotate Z'), rzData);
        if (opaData) apply(trOut.property('ADBE Opacity'), opaData);
        copyEffects(layer, outerLayer);
        try { outerLayer.inPoint = in0; outerLayer.outPoint = out0; } catch (e) { }
        try { layer.enabled = false; } catch (e) { }
        app.endUndoGroup();
    };
    winWidgets.btnPrecompText.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(557, '请选中一个文字图层')); return; }
        var layer = sel[0];
        var isText = (layer.matchName === 'ADBE Text Layer') || (layer.property('ADBE Text Properties') != null);
        if (!isText) { alert(Utils.err(558, '请选择文字图层')); return; }
        app.beginUndoGroup('文字图层预合成');
        function record(prop) { var d = { hasKeys: false }; var n = prop ? prop.numKeys : 0; if (n && n > 0) { d.hasKeys = true; d.times = []; d.values = []; for (var i = 1; i <= n; i++) { d.times.push(prop.keyTime(i)); d.values.push(prop.keyValue(i)); } } else if (prop) { d.value = prop.value; } return d; }
        function apply(prop, data) { if (!prop || !data) return; if (data.hasKeys) { for (var i = 0; i < data.times.length; i++) { var k = prop.addKey(data.times[i]); try { prop.setValueAtKey(k, data.values[i]); } catch (e) { } } } else { try { prop.setValue(data.value); } catch (e) { } } }
        function adjustAnchorData(data, dx, dy) { if (!data) return data; if (data.hasKeys) { for (var i = 0; i < data.values.length; i++) { var v = data.values[i]; data.values[i] = [v[0] - dx, v[1] - dy]; } } else { var v2 = data.value; data.value = [v2[0] - dx, v2[1] - dy]; } return data; }
        function clearKeys(prop) { if (!prop) return; var n = prop.numKeys; for (var i = n; i >= 1; i--) { prop.removeKey(i); } }
        function clearLayerKeysAndEffects(l) { var tr = l.property('ADBE Transform Group'); if (tr) { var ap = tr.property('ADBE Anchor Point'); if (ap) clearKeys(ap); var pos = tr.property('ADBE Position'); if (pos) { if (pos.dimensionsSeparated) { var px = tr.property('ADBE Position_0'); var py = tr.property('ADBE Position_1'); if (px) clearKeys(px); if (py) clearKeys(py); } else { clearKeys(pos); } } var sc = tr.property('ADBE Scale'); if (sc) clearKeys(sc); var rot = tr.property('ADBE Rotation'); if (rot) clearKeys(rot); var ori = tr.property('ADBE Orientation'); if (ori) clearKeys(ori); var rx = tr.property('ADBE Rotate X'); if (rx) clearKeys(rx); var ry = tr.property('ADBE Rotate Y'); if (ry) clearKeys(ry); var rz = tr.property('ADBE Rotate Z'); if (rz) clearKeys(rz); var opa = tr.property('ADBE Opacity'); if (opa) clearKeys(opa); } var fx = l.property('ADBE Effect Parade'); if (fx) { for (var i2 = fx.numProperties; i2 >= 1; i2--) { try { fx.property(i2).remove(); } catch (e5) { } } } }
        function copyProperty(src, dst) { if (!src || !dst) return; var n = src.numKeys; if (n && n > 0) { for (var i = 1; i <= n; i++) { var t = src.keyTime(i); var k = dst.addKey(t); try { dst.setValueAtKey(k, src.keyValue(i)); } catch (e) { } } } else { try { dst.setValue(src.value); } catch (e) { } } }
        function copyEffects(fromLayer, toLayer) { var fromFx = fromLayer.property('ADBE Effect Parade'); var toFx = toLayer.property('ADBE Effect Parade'); if (!(fromFx && toFx)) return; for (var i = 1; i <= fromFx.numProperties; i++) { var eff = fromFx.property(i); var newEff; try { newEff = toFx.addProperty(eff.matchName); } catch (e) { newEff = null; } if (!newEff) continue; try { newEff.name = eff.name; } catch (e2) { } for (var j = 1; j <= eff.numProperties; j++) { var sp = eff.property(j); var dp = newEff.property(j); if (!dp) continue; if (sp.numProperties && sp.numProperties > 0) { for (var k = 1; k <= sp.numProperties; k++) { var sp2 = sp.property(k); var dp2 = dp.property(k); if (dp2) copyProperty(sp2, dp2); } } else { copyProperty(sp, dp); } } } }
        function clearTextAnimations(l, c) { var anims = l.property('ADBE Text Animators'); if (anims) { for (var i = 1; i <= anims.numProperties; i++) { var an = anims.property(i); var props = an.property('ADBE Text Animator Properties'); if (props) { for (var j = 1; j <= props.numProperties; j++) { clearKeys(props.property(j)); } } var sels = an.property('ADBE Text Selector Group'); if (sels) { for (var s = 1; s <= sels.numProperties; s++) { var sel = sels.property(s); for (var m = 1; m <= sel.numProperties; m++) { clearKeys(sel.property(m)); } } } } } var tp = l.property('ADBE Text Properties'); var doc = tp ? tp.property('ADBE Text Document') : null; if (doc) { var n = doc.numKeys; if (n && n > 0) { var v; try { v = doc.valueAtTime(c.time, false); } catch (e) { v = doc.value; } for (var i2 = n; i2 >= 1; i2--) { try { doc.removeKey(i2); } catch (e2) { } } try { doc.setValue(v); } catch (e3) { } } } }
        function centerInnerText(innerLayer, compItem) { var rect = null; try { rect = innerLayer.sourceRectAtTime(compItem.time, true, true); } catch (e1) { try { rect = innerLayer.sourceRectAtTime(compItem.time, true); } catch (e2) { try { rect = innerLayer.sourceRectAtTime(compItem.time); } catch (e3) { rect = null; } } } var trIn = innerLayer.property('ADBE Transform Group'); var apIn = trIn ? trIn.property('ADBE Anchor Point') : null; var posIn = trIn ? trIn.property('ADBE Position') : null; if (rect && apIn) { var origAp = apIn.value; var ax = rect.left + rect.width / 2; var ay = rect.top + rect.height / 2; var aVal = (origAp && origAp.length === 3) ? [ax, ay, origAp[2]] : [ax, ay]; try { apIn.setValue(aVal); } catch (e4) { } } var cx = compItem.width / 2; var cy = compItem.height / 2; if (posIn) { try { if (posIn.dimensionsSeparated) { var px = trIn.property('ADBE Position_0'); var py = trIn.property('ADBE Position_1'); if (px) try { px.setValue(cx); } catch (e6) { } if (py) try { py.setValue(cy); } catch (e7) { } } else { var orig = posIn.value; var pVal = (orig && orig.length === 3) ? [cx, cy, orig[2]] : [cx, cy]; posIn.setValue(pVal); } } catch (e8) { } } }
        var tr0 = layer.property('ADBE Transform Group');
        var ap0 = tr0.property('ADBE Anchor Point');
        var pos0 = tr0.property('ADBE Position');
        var sc0 = tr0.property('ADBE Scale');
        var rot0 = tr0.property('ADBE Rotation');
        var ori0 = tr0.property('ADBE Orientation');
        var rx0 = tr0.property('ADBE Rotate X');
        var ry0 = tr0.property('ADBE Rotate Y');
        var rz0 = tr0.property('ADBE Rotate Z');
        var opa0 = tr0.property('ADBE Opacity');
        var apData = record(ap0);
        var posSep = pos0 ? pos0.dimensionsSeparated : false;
        var posData = null, posDataX = null, posDataY = null;
        if (posSep) { posDataX = record(tr0.property('ADBE Position_0')); posDataY = record(tr0.property('ADBE Position_1')); } else { posData = record(pos0); }
        var scData = sc0 ? record(sc0) : null;
        var rotData = rot0 ? record(rot0) : null;
        var oriData = ori0 ? record(ori0) : null;
        var rxData = rx0 ? record(rx0) : null;
        var ryData = ry0 ? record(ry0) : null;
        var rzData = rz0 ? record(rz0) : null;
        var opaData = opa0 ? record(opa0) : null;
        var dup = layer.duplicate();
        clearLayerKeysAndEffects(dup);
        clearTextAnimations(dup, comp);
        var dupIndex = dup.index;
        var newComp;
        try { newComp = comp.layers.precompose([dupIndex], layer.name + '_预合成', true); } catch (e) { app.endUndoGroup(); alert(Utils.err(556, '预合成失败')); return; }
        if (!(newComp && newComp instanceof CompItem)) { app.endUndoGroup(); alert(Utils.err(556, '预合成失败')); return; }
        newComp.pixelAspect = comp.pixelAspect; newComp.frameRate = comp.frameRate;
        var outerLayer = comp.layer(dupIndex);
        var innerLayer = newComp.layer(1);
        var rect = null; try { rect = innerLayer.sourceRectAtTime(newComp.time, true, true); } catch (e1) { try { rect = innerLayer.sourceRectAtTime(newComp.time, true); } catch (e2) { try { rect = innerLayer.sourceRectAtTime(newComp.time); } catch (e3) { rect = null; } } }
        if (rect) { var w = Math.max(1, Math.ceil(rect.width)); var h = Math.max(1, Math.ceil(rect.height)); var left = rect.left; var top = rect.top; newComp.width = w; newComp.height = h; var pIn = innerLayer.property('ADBE Transform Group').property('ADBE Position'); var vIn = pIn.value; pIn.setValue([vIn[0] - left, vIn[1] - top]); apData = adjustAnchorData(apData, left, top); }
        var trIn = innerLayer.property('ADBE Transform Group');
        clearKeys(trIn.property('ADBE Anchor Point'));
        clearKeys(trIn.property('ADBE Position'));
        clearKeys(trIn.property('ADBE Rotation'));
        clearKeys(trIn.property('ADBE Orientation'));
        clearKeys(trIn.property('ADBE Rotate X'));
        clearKeys(trIn.property('ADBE Rotate Y'));
        clearKeys(trIn.property('ADBE Rotate Z'));
        clearTextAnimations(innerLayer, newComp);
        centerInnerText(innerLayer, newComp);
        var trOut = outerLayer.property('ADBE Transform Group');
        apply(trOut.property('ADBE Anchor Point'), apData);
        if (posSep) { var posOut = trOut.property('ADBE Position'); if (posOut && posOut.dimensionsSeparated) { apply(trOut.property('ADBE Position_0'), posDataX); apply(trOut.property('ADBE Position_1'), posDataY); } else { var times = []; var seen = {}; if (posDataX && posDataX.hasKeys) { for (var i5 = 0; i5 < posDataX.times.length; i5++) { var t = posDataX.times[i5]; if (!seen[t]) { times.push(t); seen[t] = true; } } } if (posDataY && posDataY.hasKeys) { for (var j2 = 0; j2 < posDataY.times.length; j2++) { var ty = posDataY.times[j2]; if (!seen[ty]) { times.push(ty); seen[ty] = true; } } } times.sort(function (a, b) { return a - b; }); for (var m2 = 0; m2 < times.length; m2++) { var tt = times[m2]; var x = tr0.property('ADBE Position_0').valueAtTime(tt, false); var y = tr0.property('ADBE Position_1').valueAtTime(tt, false); var kk = posOut.addKey(tt); posOut.setValueAtKey(kk, [x, y]); } if ((!posDataX || !posDataX.hasKeys) && (!posDataY || !posDataY.hasKeys)) { posOut.setValue(pos0.value); } } } else { apply(trOut.property('ADBE Position'), posData); }
        if (scData) apply(trOut.property('ADBE Scale'), scData);
        if (rotData) apply(trOut.property('ADBE Rotation'), rotData);
        if (oriData) apply(trOut.property('ADBE Orientation'), oriData);
        if (rxData) apply(trOut.property('ADBE Rotate X'), rxData);
        if (ryData) apply(trOut.property('ADBE Rotate Y'), ryData);
        if (rzData) apply(trOut.property('ADBE Rotate Z'), rzData);
        if (opaData) apply(trOut.property('ADBE Opacity'), opaData);
        copyEffects(layer, outerLayer);
        try { layer.enabled = false; } catch (e) { }
        app.endUndoGroup();
    };
    winWidgets.btnUnPrecomp.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(559, '请先选中一个预合成图层')); return; }
        function unPrecompOne(precompMaster) {
            if (!(precompMaster && precompMaster.source && precompMaster.source instanceof CompItem)) return;
            var srcComp = precompMaster.source;
            var r = comp.layers.addNull();
            try {
                r.enabled = true;
                r.parent = precompMaster.parent;
                r.trackMatteType = precompMaster.trackMatteType;
                try { r.threeDLayer = precompMaster.threeDLayer; } catch (e) { }
                r('ADBE Transform Group')('ADBE Anchor Point').setValue(precompMaster('ADBE Transform Group')('ADBE Anchor Point').value);
                r('ADBE Transform Group')('ADBE Position').setValue(precompMaster('ADBE Transform Group')('ADBE Position').value);
                try { r('ADBE Transform Group')('ADBE Orientation').setValue(precompMaster('ADBE Transform Group')('ADBE Orientation').value); } catch (e) { }
                try { r('ADBE Transform Group')('ADBE Rotate X').setValue(precompMaster('ADBE Transform Group')('ADBE Rotate X').value); } catch (e) { }
                try { r('ADBE Transform Group')('ADBE Rotate Y').setValue(precompMaster('ADBE Transform Group')('ADBE Rotate Y').value); } catch (e) { }
                r('ADBE Transform Group')('ADBE Rotate Z').setValue(precompMaster('ADBE Transform Group')('ADBE Rotate Z').value);
                r('ADBE Transform Group')('ADBE Scale').setValue(precompMaster('ADBE Transform Group')('ADBE Scale').value);
                try { r('ADBE Transform Group')('ADBE Opacity').setValue(precompMaster('ADBE Transform Group')('ADBE Opacity').value); } catch (e) { }
                r.inPoint = precompMaster.inPoint;
                r.outPoint = precompMaster.outPoint;
        r.label = precompMaster.label;
    } catch (e) { }
    var parentList = [];
    var lockedList = [];
    var newLayers = [];
    for (var i = srcComp.layers.length; i > 0; i--) {
        var inner = srcComp.layer(i);
        parentList[i] = inner.parent ? inner.parent.index : null;
        lockedList[i] = inner.locked ? true : false;
        try { inner.locked = false; } catch (e2) { }
        try { if (inner.parent) inner.parent = null; } catch (e3) { }
        try { inner.copyToComp(comp); } catch (e4) { }
        var nl = comp.layer(1);
        try { nl.setParentWithJump(r); } catch (e5) { }
        try { nl.moveAfter(r); } catch (e6) { }
        newLayers[i] = nl;
    }
    for (var j = srcComp.layers.length; j > 0; j--) {
        var idxP = parentList[j];
        if (idxP && newLayers[j] && newLayers[idxP]) {
            try { newLayers[j].parent = newLayers[idxP]; } catch (e7) { }
        }
        if (newLayers[j]) {
            try { newLayers[j].locked = lockedList[j]; } catch (e8) { }
        }
    }
    for (var m = srcComp.layers.length; m > 0; m--) {
        if (newLayers[m]) {
            try { newLayers[m].moveAfter(precompMaster); } catch (e9) { }
        }
    }
    try { precompMaster.remove(); } catch (e10) { }
    try { if (srcComp.usedIn && srcComp.usedIn.length < 1) { srcComp.remove(); } } catch (e11) { }
    try { r.remove(); } catch (e12) { }
    }
        app.beginUndoGroup('一键解预合成');
        for (var s = 0; s < sel.length; s++) { unPrecompOne(sel[s]); }
        app.endUndoGroup();
    };
    function runAutoCrop(index) { try { var id = 0; var cmdNames = ['Auto Crop', 'Auto Crop Duration', 'Mask Crop', 'Auto Crop Preferences']; for (var i = 0; i < cmdNames.length && id === 0; i++) { id = app.findMenuCommandId(cmdNames[i]); } if (id == 0) { alert(Utils.err(560, 'It looks like you have the Auto Crop Panel installed, but not the actual plug-in. You will have to install the plug-in before Auto Crop will work.'), 'Auto Crop Not Installed', 1); } else { app.preferences.savePrefAsLong('Auto_Crop', 'Menu_Cmd', id); app.preferences.savePrefAsLong('Auto_Crop', 'Panel_Run', index); } } catch (err) { alert(Utils.wrapErr(599, String(err))); } }
    winWidgets.btnAutoCrop.onClick = function () { runAutoCrop(1); };
    winWidgets.btnCropDuration.onClick = function () { runAutoCrop(2); };
    winWidgets.btnMaskCrop.onClick = function () { runAutoCrop(3); };
    winWidgets.btnAutoCropPreferences.onClick = function () { runAutoCrop(4); };
    winWidgets.btnAnchorCenter.onClick = function () { setAnchorPosition(0.5, 0.5); };
    var halfCompBase64Css = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABACAMAAAC6GQAEAAAASFBMVEUAAAD//wD7sDugoAAfHwDf3wAfFgd9WB1eQhbcmjO8hCxHPAqdbiQQCwTrpTdtTRk+LA6/vwCBgQCseSiNYyEuIwnMjzBnZwBUrG+fAAAByUlEQVRYw+3Y3Y6CMBAF4LPVTmmhtPLjvv+b7rTANhvMxg7EeOFJDAj2c6pEO+CT03L5OpjhZPFSUaPAuxTxiFfUryJqzpNKefU2HFvKIQ3g+jx4BaBLOQX8FSVgmV4Bf8WhHhxW7w9YxHpw9XYgi3KQvT2o9VANzsgZtN6DGoIpt9hyewBK8lLwuqRWWoftwS11XBn7L6iezAd8MWhNjlWqNxQ7lbaxsbwd4yQBHXKc6gkcNhp4EJ8hWAk4gRrOPe2MBr63rBk41aERTdmgVTkzeL4enUNQDl0qUAQ2aLoxfYJAn56FewanVKAIjEgx6g6/1Nt7urdwBCsDZ/imJTgHymBUAUDLBfZuFIHEwxxiAVVnRkWpRpCVXtjwPOUN5HCBDUJAqAdd6POQ7UtZCIKd+bSf60EPo9QIz4ZLULcWqIgUP+rBFn6aPAMG5ALIrgWqiN4i1oOWACSnzztmKzC9gUdXDbLYzBRs3ontcqHEXGcgmt7h5+sDCsCz/+hvx5Yieg/iUF4KtoI19g7kaP0tBB8viUs/2Z60aB8gAYv4uPH5LuDBxmfxLrcFPN6abQcLKGwez29vz2/Ai/pOtxyKuPfk4idn5QdS5hom/3q9BgAAAABJRU5ErkJggg==';
    var btnFrameNumBase64Css = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAO4AAABPCAMAAADbcAlbAAABwlBMVEX////+/v8AAAAGBgb6+vr8/PwCAQIDBQMA/wAAAP8EAgQFBQVOTk7/AP/8/P/9/f6EhISqqqoICAgGB//j4/9HR/8DBP////v5+foA/gC9vb0A+gAGAga8vLw/Pz+np6caGhqDg4MMDAz+AP46OjojIyNvb29MTEyfn5/4+PgQEBD7APsA/ACMjIweHh7S0tJoaGi5ubnCwsIqKipUVFREREQUFBQApgDv7++Tk5MAkwDm5uaTAJPZ2dklJiamAKYvMDB1dXWYmJh5eXkzMzM2NjakpKTMzMze3t6Hh4d+fn6+vr61tbWwsLACLAL39/f6APrj4+NjY2NXV1f8APzo6OjIyMjV1dWsrKxaWloCFwIwPP9cXFwxMTFPWP/FxcVzAXOQlv/z8/MBSAEAfABcZ//4APgOHSDs7f/s7OzJAMmxALFeXl4hR08gICAA6AAA1QCdov+MAIwBXwHR0v+cAJw+h5Z4gP8IEBIAwAC5vP+Dhf9k3fWuAK5dAF0AmQDd3//Lz//Cw/+us/9CT/8eLf9bx99Hna8uZXAArgBtdv8IGP8BaQEAiwDW2f9Uuc5PrL+7ALs1c4FGAUYCOwIAvQBi845fAAASRElEQVR42uSZV4/UMBRGr53EAQfGMHRYiui99y56770LEKKJjhAginhDggcE/F/ujXGuHSfDDCBe+HZ3EvmMnRw5cRwv/I/JmmKImMFI1puIRiJ+k0AL+c2I34HiHxED0LOOcKF992Ejrk49OBkzdepku8FMXrGMqu1dcdCVu28cXHEGEC1bURa40P7kqVczYWAL1eHGbA4uAAPHkYSNUa4jOU3EpYR0oDsgYD2dW9gYkk1IrnNjbgfJPjBkJqrUdAVkM2RD1kBm4HITWQUihXlNZO1RSGF5E1GbYAHsl01ZBhNhTyM5hORgI9mB5GwjOQCpgFCXncvdbKtMiiIvXGivK0dAamB2SX4iu0nkbtI9KbsFxsK8TCIfkO5cJFTIuEjUTNJdQiTnciJFqTsaCTfmmpuKdVbKJGiMNl05H8kWPErYGJ32KEjBJu5k4XQLnReJS5HkOpHzrC6SILqQu0h3tUx0gJTK5dJSF4kK6+TS6jYQXepOp9b0kB7CaPrVShVyRamLLeshjtYqsbpaaUsYJf3ozpF41CCerlKSQhuF8XQVh6DWpDux1NVU4KqonHSRoC4WMcFo5XSVDs+g0i10SKzuRNSVtTrK6ZIdRNasW8itOzZUWbJQeroXPm/kXFCebu6Rd0dU7nSR3HzH5JvydT955IbKnW6h5dvnm12ev5U6d7oRqXS1/OqRa1J3f6ELQLpotwY4Ymmpm5Fuoo4M83JEJax7YYpHbvDFjLoPPfIp0H3kkZusm2h5byTnuRyqLuYhudkjX1hXDclrHrlb6caxshg7VMlpMDH9GbgzI9CdsnhKlVD34bAKBLoyf+SRp76u+s4k0B2S20beWnTs2CLMrZGb5VCCuhOt7pORt7AcIZI3nm4hryGhEHG6P8WiTg51jbulYX1Nd9ikYcMmUYYtrulaMgw/It3F+H2Ci2u6L4ctxlJKrHtq5KxZ1E+LIt1jWI4Qv3GvprtoFobIoLruGifdrrt3WRf/SDcPdBdjOWWx1V1gH0Sq1LUJerebl7q2Uqy7CKXadG0WOd0FrGsrka5KPN3I+q/pIgp05W/qHvsD3UWsa71adeeUuvwtuphDXes0WO+WNwBJxRczxulq1F1Aupp7d5bVdSMz6qIMuhKJL2aqQbp8MWNYl2VF/7qTfkd3WKC7wOlOmdSoy70769hf0IVQ1/mzruird5Neukdj3cUD9W677siShbpDnu6pfnqX713mLSNziy6lTZeyOOxdSbp2zGZdHqqwC33diU6Xpbx7Vw65exfrsa6VpMSdzLopJsM0PHfxB7O47blLJNLFUgyRUNc+dwmwLj93Maf4ucu6t07ZuOcu6+IT+dSpRfjc7V83nlV1W2dV+a9nVd3WWVU3r8+qNI/MwayKdaNZVajLcSOzs2PrWHfV9D3TbfaMnr+WexfnzOu8XAh03zH4eMTTlfnnj0y+ebpK3vTIDU9Xy2tvtrnco5mx08U5872KvLnGujRnfsPkSd+6RS6DaNbVKgzr1ojmWVW9itOt15FKs27tvUcXTlfVCA9VtTqKdXk0DubM7o0IWy8SSrnRre+7yn8jqr+78gtgnbBu0FypbO/dQmk9RNG4pc/6+66uuKp0c42hIpvaCyDrCor3et9Fz8TPz9WMaUgwFroFA17N4AUBW8etZtgCr0290OrOdKXFzyAiXVrN4MbsputWM4JyStfqUgmXlvszI123pYDVXSsbMo0u5u1NZCuYlrWqha1rVZJ0RzWSvSjVvlY1efC1qmg5jvdKdGj66Ch7VhKb3ECmrwBh4OqeBnLIgIG9e87F6NxRJFuwTlxpPWSwr5GcpjXK6Q1kzz4k1xvAuT1nwbTp9g5VaiGilRjRgeYYkbUeyAy8ztwxnbY6VWwLsWuW1pLRH5E6sJTqT2gMwO8Rw417O6JHnVbUvOYad2WvuUj8qnz7/di/lImNi/7utCYO1tj72z11fTdLPW22ztLMZKmpCjpwZfiYv5Pxz8DwiWAyU52U6MCHwY4z/DV0uDEbXp/rT7e66zLh6f6tBLpZGtxxpDtQfqkr2gcyYSnKnl1yf97JUcsADHDvjv8rQd0O/ysS4Pqo86k7VdId6Di2d10i6350U7h+SdrMNeB6d9xf7N0ODyBbdi6VM9eDqXRfDdjai3Zd52Q/gjDK4PRWeXLHhtVSKTkPC63u64vj/lLeg3GyV8vJywzStSdl4NlgjV18TLqxhvNtH8jsHv7ulocBgzOfRG6AlJ+7fzcCRsilG+ZYXdcvZvBmmtdcqw7urZvBKDkVUgyckOV//2y56fytVIczc5cAXPZ1KYO31lu3x0CGMXD+EvUo/p2ThZxxHcSvHsqNV4xg3OsJn24vdYMbrWd/UBj3WmLuQ5eSZiBK7zNS0VpjrCv60IU+dLMUxK90od/GHPF1GbRY89Q5gxXYu7OjtjtGmE5rJ8eNMabUsXG6UWOmY/BXCG6nX2v+aj+6xn4lhQ2yK3dCWnF/2tVfY/E13a+uG287P3i1vpc2giD87XWXEpCdgkXyUptI/NFCW6tNaJEExFq1tgTti+Vo4ISDFEohIATSFzXxpYJ/c2+zSfYu52bvLPo96OruzN6X2Zv5dkj+F0TPZKNrVghUo9S8D4pPM6Az8Ac9MJczE5W70IXERej73TakcXaH6GYOMscb77F3AJHI54SwdRnML/T0x57VmSUuDGO6NLVConMVBFcFX/E1zrIHOT/db573XeUpQUMIBdy0AISFvy66YoihGbPSRZwuaSgjRriIiKJ9Veim6CIn3XSqS2dFcHz1vLn0hV+CJPyCiW5q9zSY/SY2pjtlG9G9gFRCPYR0nxg9srI2Axtdjq2S6rxTVI52F0eo/jiBkIj05KV6CHsRIOxXjNEHCNsTEhvR5Tj8aCzeKgsJiuh2M9M184b+zDiYRQQsetUixDDKBq8gcOZfB2fau80ZYc8zWAe3iXQCG9P9lGjEcRZNRYd5IQrydDzM1jHczh/u1oVedOxVOYQK80apsazRqK2hGfphayF6dzGjCBDqv5cnRgfgKQ2SpvulZrY5AdfpKgoupY+fhqNVkYMuR1m9t0KX+6KBQDsoAsF8oQ85q+3DEkZ2yWVUVXwbUisk2tdhqhGTXXKpQab+lFLLm028EJw117dSXzyVDL5KIc6s6Baahu5trU8/BFL6LZeudtPVFff1KYbY8A7BiZTUUD/0ey1VJXLQHa1XsNE1dfenlhmkMa7wrRbkmO1d6drzNiZq6qjkVQ62d3a2d45r3h5E3Pl5Wz3DQB1mOJy5dTVxgYju0hF4wjaCxJ+WGgfSfROz62p7O85cAN9vRlp5jKU6aOJV4mZePcRZoWWcWopABkGj/qqr7yc+A6BtDdv+fDcIgtCHg65DcpmWbiLcRpeeNrw49mN0Semc4Lxz3ZIgR7/aTZewt/Lrkdrj5eqK2sbQlegtFIbwzf/zi3R3IiPUG4vv5kaoLK8246KI8LQ7GIR9QGbqV88UmgLPlyqr0S67m6XaIXhsKaEXdBSCPlgGZ5Ygu+liWs0lndKE3v/ThUFqqZl0OHNIrizdBjaW6qRWJouAunFLma/0AdYHJX2RSOlq0xqzOXOzzko3fvYdRSAfXaszIkPXfWLy0zVIOuf3D11z+L2jKADMztsMDwH2YPtg5lWZYe3zkxHKZfNrCDVIjMtj6GVpqKm0s/K/3q3vN2koCuNXbZOWxNEnY7JSGmhrk9ZCaTNCILSl/OggBggwEpYlvpglc4/GB5/VN41/seeAitM4jWZ+WdnZvefH/e65a2/p6ZI2Lut8fFA7KNPB4k0vtzg7aPzsLJ0UHt56IqPuAHcPrs2wcffYFO7fTvceV94oEAFIAkNVBYA+9rJKHzJIBAx136sCorCDBIH7WZRZVcQ3IzbgY+fga+WNwS0M9YsesLfeO1GgfDXhTkNmRYb4xQ2HFH6Io5ISHwbLfJ/9/ZnpZ9ZcVyUagR6cbw3IBDKN+wDXjOHLqzRFQRTMLiDvmtAdRySKCq5cMCTSdVjXy8iDwi2kaNWAcAuQH/FbxasY6LVg0YO8977Yshm7Aik5TUPEvPotjjOuQeLyr9wkLbARdnEijUSJ49Bn2AP6PgDSvEm38Au66M422rxArCQJuiM8941MhgTRCgEB2RCQR36cQUEvrKWzmQaBx3hRrwVxQ4cswR5cJX5SOCf1Fy9fkC0uyDZvhDG+o6vgtFXVLgeqQiM3aigPUXUgA/o1FERrBWhU5kWSa5bnry83oCHJmCW1wJ2qkBXkk20SVwrFfRxuKZnAoqPlpHmgyzjQZdygO7J6/tDsQxGQroRRNbzvAYZ7NKoLqG3PihFWeUwkcfXcX9SAiANpJ3Hs2/FOLtnqzGnOiPjLV6/evEDUL5tV+BdbU8H3dI/HgbZym5AkdC+vExsnJiTjalaB6FnTTQ1nLZO5VB/Fm4DjMIe2mfrluQEumGugkwUnOnZxXsLpJRUN4XqTOtjTveXekcF0g5NmVQvbFIfoTtCuZksDlElohQzmejq047N02oWA5kjXg8BddgHHPXXDsMPlkQrs6aKdpmvI6OLFmy701ePT07yVJDEUST7QXbV6YX8yYLHWRjLArAnZ0Z+OgeJ6sirF5bzE09pvB1EQmCcaUEsaaVhchhRHQD60Rq152yG6r/HxA4T6Rf3iaDwYu1DkP6DL2ZWM6ePptDHxOLuDdfUkHT9zIAFoPtFhlpLBxM3TWcDZHWlFS6tmERBElUSz1hYUolt2nZnXHEGk9L59D9TOErs0MfPHLQgHugLi4XR6fLHArtw4rDesAi9YDMcUa5oMpnacjizObtuyrLCa6UBmDNJwMQogEd3KFJ0wOOHRSfjwCk7Ztst1s1KeQNjTvf3ekekSPMMeIDUhY3vlLZtZDlFWZAx9wC2tVrZ5nF9EoOHW+3rkbRUQByRTrTgLd3EGrcVlPu6Q/ctP7998QtYYLJNWOrFjCIeKVwBO1FzrWuIA53lUOjP4dKTs6JqTeidJy63TPlQ0h1U9irZESwImLW3e5hpWheiGs8RcRpBVmtfX0Bv20rb9Czfh5P+eLi9mPz3yF08nzUqsIjruYWahNOb1duRDQrA9g3tU3i6vIaCcP20tjgraznmxEJsXjijQMCZm1A6aNOuMV28RZaUwqKfjMmf3K11U8zxtJu2tOe4CrRR2GZuVCgWrI6BrTRw/SeajECrG7nF5YfLTdeIVFzbuFAKv1qSFjtW7H/Cp6t1riM55MjdOTXtc/57uL7HLrifFpxjkAGQYlz0sLTw9ggqzHM37gFZHHDeslLLkDPVVD9lMAf2B8ag4bAGQIDytqUtDe+7g9XsF795BRCPQXbviZ1C+ZVd2omDkaEMQBExbGJwh7kCWMHShwlthmx8vUgcyVsG0iWjp7bJbGhZnPsCKDQujzHkQQFTevXzxnnpLRbTcZFOEcoPuL5LMdIFz2zlucTkvgod+8em42CYa2eWs/Yh650PATv2SRwRjdPIsP+lBgVA5660LFauZSZgPUDvZlE8MvH776j1PuzqqonisTTZ8ufxuMduZ35EkXuDDSX86sc5o6sTiaEhxtJGIcas56QF+Cw277z/nf2MnaWWXz02rGexmXmibbqELvHrz9s1HXhhznF+EpRjin9JVJNDC9Lm8Gl5SDQxHfUzm0bXneYLEsccpKD7OYwiNq/PzQAcMM1/YZrguDPvQ3Qj6PBrZEKC+7AEKomM9HFyD1/d3b3hSfvTOKbgkG5V5TTd4XYlS4HVrgFVG7AJ2A16qYJr2ssAD9DS+Km+ay8L0GqrbheE7jQbZvCC8FkVMznvlDP0nwdcL0a33jl+r1dFzvu51GBEggUEtDq4DKDA8qNSqgyHztGcOAM2A6KiQ2EiFTNwgcrW5oVRBSjVBvPF2tgC9u6MrYgdDxV6UYEhRxjmqcRxxH0cSyaCvAoLGygYUAI7zxYZ+SQ6qBhlc0zD+iO6+Wp2iCgrhyyYWCrftfviyClXhnarMG1tq5FJ1WpAQSYKsCrIksCEkNuVe0pN5C6zsHcl7ujvXPHQG6xHYVCFZZVFkFQmCxHH2jSQDkqpK7EiWVbYTRQ7HID0iya08/P2e+dZvG7ha/W5xqFa/e1z9ju69QhwW7xrWiIbRuPs4IT1ovZUu8/0f4Kfz/wO/f8q/L0nYFa8TDvL9b2CZW/cKB+nQ/a3hhsJB3u3f9sq/dUbHbc4Oqj874zLpv6nG+vdKtnv/8oz2b79i5p7PRq+0Pndj+qMAAAAASUVORK5CYII='
    var Base64Css = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAKCAMAAADxROxiAAAANlBMVEXn5+cAAADn5+fn5+fn5+fn5+fn5+fn5+fo6Ojn5+fn5+fm5ubn5+fm5ubo6Ojf39/n5+fn5+dslNEpAAAAEXRSTlO/AJ/fH2Cvf8/vj1A/z28QLxQbNmIAAAC0SURBVBjTVdBLrsQgDETRKmz+hKT2v9nn7s6AdwdwkJCMwMY19hwF9Pxrsaa3Q4DQBrAns36BsGQtpUv/1LsVdLOH5JQzQsoyADq1k1nqVeOOAVCJ1QFT6dcQDzUzK3JlAjAheoBqUiniIe6SKmpMjpq+O9B6A6BTNAtc38dtQYtOpFXQ7qpD78UmZxyvrOmaKHOg2xAP0bpFckLlXooceuMh7unuq958Vkxfnw/P2T/NeugPelIKHaGnaAgAAAAASUVORK5CYII=';
    var btnCropDurationBase64Css = Base64Css;
    var btnSpriteMarkerBase64Css = Base64Css;
    var btnNoBrainBase64Css = Base64Css;
    var btnCanvasBase64Css = Base64Css;
    var webSettingBase64Css = Base64Css;
    var btnExportBase64Css = Base64Css;
    var panelProjectToolBase64Css = Base64Css;
    var panelMemoryToolBase64Css = Base64Css;
    var panel3Base64Css = Base64Css;
    var panel4Base64Css = Base64Css;
    var extraPanelBase64Css = Base64Css;
    var sitePanelBase64Css = Base64Css;
    var atlasPanelBase64Css = Base64Css;
    var panelUnifiedRenameBase64Css = Base64Css;
    var panelPrecompToolBase64Css = Base64Css;
    var panelParentToolsBase64Css = Base64Css;
    var panelQuickToolBase64Css = Base64Css;
    var panelAnchorHelperBase64Css = Base64Css;
    var btnSpriteCropMarkBase64Css = Base64Css;
    var btnTimelineCropBase64Css = Base64Css;
    var helpDialogImagePresetByTitle = {
        "转为半大小合成": halfCompBase64Css,
        "截图数": btnFrameNumBase64Css,
        "时间轴裁切": btnCropDurationBase64Css,
        "精灵图标记": btnSpriteMarkerBase64Css,
        "静帧标记": btnNoBrainBase64Css,
        "Canvas": btnCanvasBase64Css,
        "网页导出设置": webSettingBase64Css,
        "导出": btnExportBase64Css,
        "项目整理": panelProjectToolBase64Css,
        "内存清理": panelMemoryToolBase64Css,
        "非网页循环动画标记": panel3Base64Css,
        "事件标记": panel4Base64Css,
        "额外功能": extraPanelBase64Css,
        "脚本站点": sitePanelBase64Css,
        "精灵图长宽设置": atlasPanelBase64Css,
        "修改名称": panelUnifiedRenameBase64Css,
        "预合成辅助": panelPrecompToolBase64Css,
        "父子层导出辅助": panelParentToolsBase64Css,
        "快捷功能": panelQuickToolBase64Css,
        "锚点设置辅助": panelAnchorHelperBase64Css,
        "序列帧动画一键裁切并标记": btnSpriteCropMarkBase64Css,
        "合成裁剪": btnTimelineCropBase64Css
    };
    if (winWidgets.btnHalfCompHelp) {
        winWidgets.btnHalfCompHelp.onClick = function () { showHelpDialog("转为半大小合成", "将当前合成缩小为 0.5，再外套一个等尺寸合成放大回原尺寸。\n适合快速生成半尺寸版本。"); };
    }
    if (winWidgets.btnHalfCompHelpNewbie) {
        winWidgets.btnHalfCompHelpNewbie.onClick = function () { showHelpDialog("转为半大小合成", "将当前合成缩小为 0.5，再外套一个等尺寸合成放大回原尺寸。\n适合快速生成半尺寸版本。"); };
    }
    if (winWidgets.btnCropDurationHelp) {
        winWidgets.btnCropDurationHelp.onClick = function () { showHelpDialog("时间轴裁切", "根据工作区时间范围裁切图层时长与导出范围。\n建议先检查工作区起止点是否正确。\n裁切功能需要安装 AutoCrop 插件后才能使用。"); };
    }
    if (winWidgets.btnCropDurationHelpNewbie) {
        winWidgets.btnCropDurationHelpNewbie.onClick = function () { showHelpDialog("时间轴裁切", "根据工作区时间范围裁切图层时长与导出范围。\n建议先检查工作区起止点是否正确。\n裁切功能需要安装 AutoCrop 插件后才能使用。"); };
    }
    if (winWidgets.btnSpriteMarkerHelp) {
        winWidgets.btnSpriteMarkerHelp.onClick = function () { showHelpDialog("精灵图标记", "自动在工作区范围内给选中图层添加精灵图标记。\n可配合“循环/当前/+1帧”选项精确控制导出帧。\n工作区范围会自动标记，请自行检查头尾冗余动画帧。"); };
    }
    if (winWidgets.btnSpriteMarkerHelpNewbie) {
        winWidgets.btnSpriteMarkerHelpNewbie.onClick = function () { showHelpDialog("精灵图标记", "自动在工作区范围内给选中图层添加精灵图标记。\n可配合“循环/当前/+1帧”选项精确控制导出帧。\n工作区范围会自动标记，请自行检查头尾冗余动画帧。"); };
    }
    if (winWidgets.btnNoBrainHelp) {
        winWidgets.btnNoBrainHelp.onClick = function () { showHelpDialog("静帧标记", "给选中图层添加静帧标记，用于静止帧导出。\n可选择首帧/当前帧进行标记。"); };
    }
    if (winWidgets.btnNoBrainHelpNewbie) {
        winWidgets.btnNoBrainHelpNewbie.onClick = function () { showHelpDialog("静帧标记", "给选中图层添加静帧标记，用于静止帧导出。\n可选择首帧/当前帧进行标记。"); };
    }
    if (winWidgets.btnCanvasHelp) {
        winWidgets.btnCanvasHelp.onClick = function () { showHelpDialog("Canvas", "导出为 Canvas 渲染格式。\n适合需要更强控制或兼容性的场景。"); };
    }
    if (winWidgets.btnCanvasHelpNewbie) {
        winWidgets.btnCanvasHelpNewbie.onClick = function () { showHelpDialog("Canvas", "导出为 Canvas 渲染格式。\n适合需要更强控制或兼容性的场景。"); };
    }
    if (winWidgets.webSettingHelp) {
        winWidgets.webSettingHelp.onClick = function () { showHelpDialog("网页导出设置", "设置网页导出相关参数：动画类型、单位、进场/循环等。\n通常先选动画类型，再选单位与播放方式。"); };
    }
    if (winWidgets.webSettingHelpNewbie) {
        winWidgets.webSettingHelpNewbie.onClick = function () { showHelpDialog("网页导出设置", "设置网页导出相关参数：动画类型、单位、进场/循环等。\n通常先选动画类型，再选单位与播放方式。"); };
    }
    if (winWidgets.btnExportHelp) {
        winWidgets.btnExportHelp.onClick = function () { showHelpDialog("导出", "导出当前合成数据。\n导出前建议确认合成尺寸与帧率。"); };
    }
    if (winWidgets.btnExportHelpNewbie) {
        winWidgets.btnExportHelpNewbie.onClick = function () { showHelpDialog("导出", "导出当前合成数据。\n导出前建议确认合成尺寸与帧率。"); };
    }
    if (winWidgets.btnFrameNumHelp) {
        winWidgets.btnFrameNumHelp.onClick = function () { showHelpDialog("截图数", "设置截图帧数序列。\n示例：2-4-3-5 表示序列帧共 14 帧，中间部分不截图用前一帧显示。"); };
    }
    if (winWidgets.panelProjectToolHelp) {
        winWidgets.panelProjectToolHelp.onClick = function () { showHelpDialog("项目整理", "将图层移动到导出文件夹或清理未使用层。\n适合导出前整理项目结构。"); };
    }
    if (winWidgets.panelMemoryToolHelp) {
        winWidgets.panelMemoryToolHelp.onClick = function () { showHelpDialog("内存清理", "手动清理缓存，或开启定时自动清理。\n适合长时间编辑后释放内存。"); };
    }
    if (winWidgets.panel3Help) {
        winWidgets.panel3Help.onClick = function () { showHelpDialog("非网页循环动画标记", "为非网页导出场景添加循环起止标记。\n导出后可在目标引擎中读取。"); };
    }
    if (winWidgets.panel4Help) {
        winWidgets.panel4Help.onClick = function () { showHelpDialog("事件标记", "在时间线上添加事件标记。\n导出后可用于触发交互或音效。"); };
    }
    if (winWidgets.extraPanelHelp) {
        winWidgets.extraPanelHelp.onClick = function () { showHelpDialog("额外功能", "提供导出视频与自动收纳等附加选项。\n可按需要开启。"); };
    }
    if (winWidgets.sitePanelHelp) {
        winWidgets.sitePanelHelp.onClick = function () { showHelpDialog("脚本站点", "跳转到插件发布页或教程页。\n遇到问题可优先查看手册。"); };
    }
    if (winWidgets.atlasPanelHelp) {
        winWidgets.atlasPanelHelp.onClick = function () { showHelpDialog("精灵图长宽设置", "设置精灵图导出尺寸与排列方式。\n影响导出图集的最终大小。"); };
    }
    if (winWidgets.panelUnifiedRenameHelp) {
        winWidgets.panelUnifiedRenameHelp.onClick = function () { showHelpDialog("修改名称", "批量修改图层或源名称。\n可按条件勾选并统一更名。"); };
    }
    if (winWidgets.panelPrecompToolHelp) {
        winWidgets.panelPrecompToolHelp.onClick = function () { showHelpDialog("预合成辅助", "快速将形状/文字预合成或解除预合成。\n适合整理复杂合成结构。"); };
    }
    if (winWidgets.panelParentToolsHelp) {
        winWidgets.panelParentToolsHelp.onClick = function () { showHelpDialog("父子层导出辅助", "提供父层转空对象与父子层自动排列。\n用于解决导出层级问题。"); };
    }
    if (winWidgets.panelQuickToolHelp) {
        winWidgets.panelQuickToolHelp.onClick = function () { showHelpDialog("快捷功能", "常用时间与循环辅助工具。\n用于快速设置工作区、时长与循环。"); };
    }
    if (winWidgets.panelAnchorHelperHelp) {
        winWidgets.panelAnchorHelperHelp.onClick = function () { showHelpDialog("锚点设置辅助", "快速复制/粘贴锚点，并提供九宫格锚点定位。"); };
    }
    winWidgets.btnFixParentOrder.onClick = function () {
        var proj = app.project;
        if (!proj) {
            alert(Utils.err(550, '未检测到项目'));
            return;
        }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) {
            alert(Utils.err(536, '请打开一个合成'));
            return;
        }
        function isDescendantOf(layer, maybeAncestor) {
            var cur = layer.parent;
            while (cur) {
                if (cur === maybeAncestor)
                    return true;
                cur = cur.parent;
            }
            return false;
        }
        function getDepth(layer) {
            var d = 0;
            var cur = layer.parent;
            while (cur) {
                d++;
                cur = cur.parent;
            }
            return d;
        }
        app.beginUndoGroup('整理父子层顺序(导出用)');
        try {
            for (var pass = 0; pass < 6; pass++) {
                var allLayers = [];
                for (var i = 1; i <= comp.numLayers; i++) {
                    var l = comp.layer(i);
                    if (l && l.enabled && l instanceof AVLayer) {
                        allLayers.push(l);
                    }
                }
                var parentMap = {};
                var parents = [];
                for (var i = 0; i < allLayers.length; i++) {
                    var l = allLayers[i];
                    if (l.parent && l.parent instanceof AVLayer) {
                        var p = l.parent;
                        if (p.containingComp === comp && !parentMap[p.index]) {
                            parentMap[p.index] = p;
                            parents.push(p);
                        }
                    }
                }
                parents.sort(function (a, b) { return getDepth(b) - getDepth(a); });
                var changed = false;
                for (var pIndex = 0; pIndex < parents.length; pIndex++) {
                    var parentLayer = parents[pIndex];
                    if (!parentLayer || !parentLayer.containingComp || parentLayer.containingComp !== comp)
                        continue;
                    var bottomMostDescendant = null;
                    for (var i = 1; i <= comp.numLayers; i++) {
                        var l = comp.layer(i);
                        if (l && l.enabled && l instanceof AVLayer && l !== parentLayer) {
                            if (isDescendantOf(l, parentLayer)) {
                                bottomMostDescendant = l;
                            }
                        }
                    }
                    if (bottomMostDescendant && parentLayer.index !== bottomMostDescendant.index + 1) {
                        try {
                            parentLayer.moveAfter(bottomMostDescendant);
                            changed = true;
                        }
                        catch (e) { }
                    }
                }
                if (!changed) {
                    break;
                }
            }
        }
        catch (e) {
            alert(Utils.wrapErr(599, e));
        }
        app.endUndoGroup();
    };
    winWidgets.btnParentToNull.onClick = function () {
        var proj = app.project;
        if (!proj) {
            alert(Utils.err(550, '未检测到项目'));
            return;
        }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) {
            alert(Utils.err(536, '请打开一个合成'));
            return;
        }
        function uniqueLayerName(baseName) {
            var name = baseName;
            var exists = function (n) {
                for (var i = 1; i <= comp.numLayers; i++) {
                    if (comp.layer(i).name === n)
                        return true;
                }
                return false;
            };
            if (!exists(name))
                return name;
            for (var i = 1; i <= 999; i++) {
                var n = baseName + '_' + i;
                if (!exists(n))
                    return n;
            }
            return baseName + '_' + (+new Date());
        }
        function clearKeys(prop) {
            if (!prop)
                return;
            var n = 0;
            try { n = prop.numKeys; }
            catch (e) { n = 0; }
            for (var i = n; i >= 1; i--) {
                try {
                    prop.removeKey(i);
                }
                catch (e2) { }
            }
        }
        function copyProperty(src, dst) {
            if (!src || !dst)
                return;
            try {
                dst.expressionEnabled = false;
            }
            catch (e0) { }
            clearKeys(dst);
            var n = 0;
            try { n = src.numKeys; }
            catch (e1) { n = 0; }
            if (n && n > 0) {
                for (var i = 1; i <= n; i++) {
                    var t = 0;
                    try { t = src.keyTime(i); }
                    catch (e2) { continue; }
                    var k = 0;
                    try { k = dst.addKey(t); }
                    catch (e3) { continue; }
                    try { dst.setValueAtKey(k, src.keyValue(i)); }
                    catch (e4) { }
                    try { dst.setInterpolationTypeAtKey(k, src.keyInInterpolationType(i), src.keyOutInterpolationType(i)); }
                    catch (e5) { }
                    try { dst.setTemporalEaseAtKey(k, src.keyInTemporalEase(i), src.keyOutTemporalEase(i)); }
                    catch (e6) { }
                    try { dst.setSpatialTangentsAtKey(k, src.keyInSpatialTangent(i), src.keyOutSpatialTangent(i)); }
                    catch (e7) { }
                }
            }
            else {
                try { dst.setValue(src.value); }
                catch (e8) { }
            }
            try {
                if (src.expressionEnabled) {
                    dst.expression = src.expression;
                    dst.expressionEnabled = true;
                }
            }
            catch (e9) { }
        }
        function copyTransformAndOpacity(srcLayer, dstLayer) {
            var srcTr = srcLayer.property('ADBE Transform Group');
            var dstTr = dstLayer.property('ADBE Transform Group');
            if (!(srcTr && dstTr))
                return;
            var srcPos = srcTr.property('ADBE Position');
            var dstPos = dstTr.property('ADBE Position');
            if (srcPos && dstPos) {
                try {
                    dstPos.dimensionsSeparated = srcPos.dimensionsSeparated;
                }
                catch (e0) { }
                if (srcPos.dimensionsSeparated) {
                    copyProperty(srcTr.property('ADBE Position_0'), dstTr.property('ADBE Position_0'));
                    copyProperty(srcTr.property('ADBE Position_1'), dstTr.property('ADBE Position_1'));
                    copyProperty(srcTr.property('ADBE Position_2'), dstTr.property('ADBE Position_2'));
                }
                else {
                    copyProperty(srcPos, dstPos);
                }
            }
            copyProperty(srcTr.property('ADBE Anchor Point'), dstTr.property('ADBE Anchor Point'));
            copyProperty(srcTr.property('ADBE Scale'), dstTr.property('ADBE Scale'));
            copyProperty(srcTr.property('ADBE Rotation'), dstTr.property('ADBE Rotation'));
            copyProperty(srcTr.property('ADBE Opacity'), dstTr.property('ADBE Opacity'));
            copyProperty(srcTr.property('ADBE Orientation'), dstTr.property('ADBE Orientation'));
            copyProperty(srcTr.property('ADBE Rotate X'), dstTr.property('ADBE Rotate X'));
            copyProperty(srcTr.property('ADBE Rotate Y'), dstTr.property('ADBE Rotate Y'));
            copyProperty(srcTr.property('ADBE Rotate Z'), dstTr.property('ADBE Rotate Z'));
        }
        function buildEnabledLayerList() {
            var arr = [];
            for (var i = 1; i <= comp.numLayers; i++) {
                var l = comp.layer(i);
                if (l && l.enabled && l instanceof AVLayer) {
                    arr.push(l);
                }
            }
            arr.sort(function (a, b) { return a.index - b.index; });
            return arr;
        }
        function collectProblemParents(arr) {
            var map = {};
            var res = [];
            for (var i = 0; i < arr.length; i++) {
                var layer = arr[i];
                var parent = layer.parent;
                if (!parent || !(parent instanceof AVLayer))
                    continue;
                var nextLayer = i < arr.length - 1 ? arr[i + 1] : null;
                while (nextLayer && nextLayer !== parent) {
                    nextLayer = nextLayer.parent;
                }
                if (nextLayer !== parent) {
                    if (!map[parent.index]) {
                        map[parent.index] = parent;
                        res.push(parent);
                    }
                }
            }
            return res;
        }
        function groupChildRuns(arr, parentLayer) {
            var positions = [];
            for (var i = 0; i < arr.length; i++) {
                if (arr[i].parent === parentLayer) {
                    positions.push(i);
                }
            }
            var runs = [];
            if (positions.length === 0)
                return runs;
            var cur = [positions[0]];
            for (var j = 1; j < positions.length; j++) {
                if (positions[j] === positions[j - 1] + 1) {
                    cur.push(positions[j]);
                }
                else {
                    runs.push(cur);
                    cur = [positions[j]];
                }
            }
            runs.push(cur);
            return runs;
        }
        function convertOneParent(parentLayer, arr) {
            var runs = groupChildRuns(arr, parentLayer);
            if (runs.length === 0)
                return 0;
            var created = 0;
            for (var r = 0; r < runs.length; r++) {
                var run = runs[r];
                var bottomChild = arr[run[run.length - 1]];
                var nullLayer = comp.layers.addNull();
                nullLayer.name = uniqueLayerName(parentLayer.name + '_父级空对象');
                try { nullLayer.threeDLayer = parentLayer.threeDLayer; }
                catch (e0) { }
                try { nullLayer.parent = parentLayer.parent; }
                catch (e1) { }
                try { nullLayer.startTime = parentLayer.startTime; }
                catch (e2) { }
                try { nullLayer.inPoint = parentLayer.inPoint; nullLayer.outPoint = parentLayer.outPoint; }
                catch (e3) { }
                try { nullLayer.stretch = parentLayer.stretch; }
                catch (e4) { }
                try { nullLayer.moveAfter(bottomChild); }
                catch (e5) { }
                copyTransformAndOpacity(parentLayer, nullLayer);
                for (var k = 0; k < run.length; k++) {
                    var child = arr[run[k]];
                    try {
                        child.parent = nullLayer;
                    }
                    catch (e6) { }
                }
                created++;
            }
            return created;
        }
        app.beginUndoGroup('父层级转空对象(导出用)');
        try {
            var arr = buildEnabledLayerList();
            var selected = comp.selectedLayers || [];
            var targets = [];
            if (selected && selected.length > 0) {
                for (var i = 0; i < selected.length; i++) {
                    if (selected[i] && selected[i] instanceof AVLayer) {
                        targets.push(selected[i]);
                    }
                }
            }
            else {
                targets = collectProblemParents(arr);
            }
            if (!targets || targets.length === 0) {
                alert(Utils.err(592, '未找到需要处理的父图层（请选中父图层再点，或确保存在父子穿插结构）'));
                app.endUndoGroup();
                return;
            }
            var totalCreated = 0;
            for (var i = 0; i < targets.length; i++) {
                totalCreated += convertOneParent(targets[i], arr);
            }
            if (totalCreated === 0) {
                alert(Utils.err(593, '处理完成，但未生成空对象（可能所选层没有子图层）'));
            }
        }
        catch (e) {
            alert(Utils.wrapErr(599, e));
        }
        app.endUndoGroup();
    };
    winWidgets.btnProjectExportMove.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var root = proj.rootFolder;
        var exportFolder = null;
        for (var i = 1; i <= proj.items.length; i++) { var it = proj.items[i]; if (it instanceof FolderItem && it.name === '导出' && it.parentFolder === root) { exportFolder = it; break; } }
        app.beginUndoGroup('将项目项挪到导出文件夹');
        if (!exportFolder) { exportFolder = proj.items.addFolder('导出'); exportFolder.parentFolder = root; }
        var selLayers = comp.selectedLayers;
        if (selLayers && selLayers.length > 0) {
            var moved = [];
            for (var j = 0; j < selLayers.length; j++) {
                var src = selLayers[j].source;
                if (src && (src instanceof FootageItem || src instanceof CompItem)) {
                    var already = false;
                    for (var k = 0; k < moved.length; k++) { if (moved[k] === src) { already = true; break; } }
                    if (!already) { try { src.parentFolder = exportFolder; moved.push(src); } catch (e) { } }
                }
            }
            if (moved.length === 0) { alert(Utils.err(562, '所选图层没有可移动的源')); }
        } else {
            comp.parentFolder = exportFolder;
        }
        app.endUndoGroup();
    };
    winWidgets.btnSetWorkArea.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var secs = parseFloat(winWidgets.inputSecondsTool.text);
        if (isNaN(secs) || secs <= 0) secs = 4;
        var start = winWidgets.chkFromCurrentTool.value ? comp.time : comp.displayStartTime;
        var dur = comp.duration;
        var end = start + secs;
        if (end > dur) end = dur;
        var finalDur = Math.max(0, end - start);
        app.beginUndoGroup('设置工作区域');
        try { comp.workAreaStart = start; comp.workAreaDuration = finalDur; } catch (e) { }
        app.endUndoGroup();
    };
    winWidgets.btnSetLayerTime.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(552, '请先选中一个图层')); return; }
        var secs = parseFloat(winWidgets.inputLayerSecsTool.text);
        if (isNaN(secs) || secs <= 0) secs = 2;
        var fps = comp.frameRate;
        var delta = secs + (winWidgets.chkLayerPlusOneTool.value ? (1 / fps) : 0);
        var useCur = winWidgets.chkLayerFromCurrentTool.value;
        var startBounded = function (t) { if (t < 0) return 0; var d = comp.duration; return t > d ? d : t; };
        var endBounded = function (t) { var d = comp.duration; if (t < 0) return 0; return t > d ? d : t; };
        app.beginUndoGroup('设置图层时间');
        for (var i = 0; i < sel.length; i++) { var l = sel[i]; var start = useCur ? comp.time : l.inPoint; start = startBounded(start); var end = endBounded(start + delta); if (end < start) end = start; try { l.inPoint = start; l.outPoint = end; } catch (e) { } }
        app.endUndoGroup();
    };
    winWidgets.btnAncientLoop.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(552, '请先选中一个图层')); return; }
        var loops = parseInt(winWidgets.inputLoopTimes.text, 10);
        if (isNaN(loops) || loops <= 0) loops = 4;
        var dupCount = Math.max(0, loops - 1);
        var fps = comp.frameRate;
        var frameDur = 1 / fps;
        var plusEnd = !!winWidgets.chkLoopEndPlusOne.value;
        app.beginUndoGroup('古法循环动画');
        for (var i = 0; i < sel.length; i++) { var l = sel[i]; var dur = Math.max(0, l.outPoint - l.inPoint); if (dur <= 0) continue; var last = l; for (var k = 1; k <= dupCount; k++) { try { var nl = l.duplicate(); var delta = dur * k; try { nl.moveAfter(last); } catch (e1) { } try { nl.inPoint = l.inPoint; var out = l.outPoint; if (k === dupCount && plusEnd) { out = Math.min(out + frameDur, comp.duration); } nl.outPoint = out; } catch (e2) { } try { nl.startTime = l.startTime + delta; } catch (e3) { } last = nl; } catch (e4) { } } }
        app.endUndoGroup();
    };
    winWidgets.btnHeadTailLoop.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        var sel = comp.selectedLayers;
        if (!sel || sel.length === 0) { alert(Utils.err(552, '请先选中一个图层')); return; }
        var S = parseFloat(winWidgets.inputHeadTailSeconds.text);
        if (isNaN(S) || S <= 0) S = 4;
        var O = parseFloat(winWidgets.inputHeadTailOverlap.text);
        if (isNaN(O) || O < 0) O = 2;
        if (O > S) O = S;
        var fps = comp.frameRate;
        var frameDur = 1 / fps;
        var L = S + O;
        var split = L / 2;
        var shiftA = Math.max(0, split - O);
        app.beginUndoGroup('一键头尾循环');
        for (var i = 0; i < sel.length; i++) {
            var l = sel[i];
            var idx = l.index;
            var newComp;
            try { newComp = comp.layers.precompose([idx], l.name + '_预合成', true); } catch (e) { continue; }
            if (!(newComp && newComp instanceof CompItem)) { continue; }
            var base = comp.layer(idx);
            var baseStart = base.inPoint;
            var baseEnd = Math.min(baseStart + L, comp.duration);
            try { base.inPoint = baseStart; base.outPoint = baseEnd; } catch (e2) { }
            var A = base;
            var B;
            try { B = A.duplicate(); } catch (e3) { B = null; }
            if (!B) { continue; }
            try { B.moveAfter(A); } catch (e4) { }
            var tSplit = baseStart + split;
            try { A.inPoint = baseStart; A.outPoint = tSplit; } catch (e5) { }
            try { B.inPoint = tSplit; B.outPoint = baseStart + L; } catch (e6) { }
            try { A.startTime = A.startTime + shiftA; } catch (e7) { }
            try { B.startTime = B.startTime - split; } catch (e8) { }
            var trA = A.property('ADBE Transform Group');
            var trB = B.property('ADBE Transform Group');
            var opaA = trA ? trA.property('ADBE Opacity') : null;
            var opaB = trB ? trB.property('ADBE Opacity') : null;
            var t1 = baseStart + shiftA;
            var t2 = tSplit;
            if (opaB) { try { var kB1 = opaB.addKey(t1); opaB.setValueAtKey(kB1, 100); var kB2 = opaB.addKey(t2); opaB.setValueAtKey(kB2, 0); } catch (e9) { } }
            if (opaA) { try { var kA1 = opaA.addKey(t1); opaA.setValueAtKey(kA1, 0); var kA2 = opaA.addKey(t2); opaA.setValueAtKey(kA2, 100); } catch (e10) { } }
            try { A.outPoint = Math.min(A.outPoint + frameDur, comp.duration); } catch (e11) { }
        }
        app.endUndoGroup();
    };
    winWidgets.btnPurge.onClick = function () { try { app.purge(PurgeTarget.ALL_CACHES); } catch (e) { } };
    var autoTaskId = null;
    function scheduleAuto() { var m = parseInt(winWidgets.autoInputTool.text, 10); if (isNaN(m) || m <= 0) m = 5; var delay = m * 60 * 1000; try { if (autoTaskId) { try { app.cancelTask(autoTaskId); } catch (e2) { } autoTaskId = null; } autoTaskId = app.scheduleTask('app.purge(PurgeTarget.ALL_CACHES);', delay, true); } catch (e3) { } }
    function cancelAuto() { if (autoTaskId) { try { app.cancelTask(autoTaskId); } catch (e4) { } autoTaskId = null; } }
    winWidgets.autoCheckTool.onClick = function () { if (winWidgets.autoCheckTool.value) { scheduleAuto(); } else { cancelAuto(); } };
    winWidgets.autoInputTool.onChange = function () { if (winWidgets.autoCheckTool.value) { scheduleAuto(); } };
    winWidgets.exportButton.onClick = function () {
        if (checkVersion()) {
            exportAction(ExportType.SINGLE);
        }
    };
    winWidgets.exportToMultiInProjectButton.onClick = function () {
        if (checkVersion()) {
            exportAction(ExportType.MULTI_IN_PROJECT);
        }
    };
    winWidgets.exportToMultiInCompoundButton.onClick = function () {
        if (checkVersion()) {
            exportAction(ExportType.MULTI_IN_COMPOUND);
        }
    };
    if (winWidgets.exportButtonNewbie) {
        winWidgets.exportButtonNewbie.onClick = function () {
            syncMainFromNewbie();
            if (checkVersion()) {
                exportAction(ExportType.SINGLE);
            }
        };
        if (winWidgets.exportToMultiInProjectButtonNewbie) {
            winWidgets.exportToMultiInProjectButtonNewbie.onClick = function () {
                syncMainFromNewbie();
                if (checkVersion()) {
                    exportAction(ExportType.MULTI_IN_PROJECT);
                }
            };
        }
        if (winWidgets.exportToMultiInCompoundButtonNewbie) {
            winWidgets.exportToMultiInCompoundButtonNewbie.onClick = function () {
                syncMainFromNewbie();
                if (checkVersion()) {
                    exportAction(ExportType.MULTI_IN_COMPOUND);
                }
            };
        }
    }
    function autoMarkUnmarkedPrecompAsStill() {
        try {
            if (!(winWidgets.autoNoBrainMarkCheck && winWidgets.autoNoBrainMarkCheck.value)) {
                return;
            }
            var comp = app.project.activeItem;
            if (!(comp && comp instanceof CompItem)) {
                return;
            }
            var layers = comp.selectedLayers;
            if (!layers || layers.length === 0) {
                return;
            }
            var start = comp.workAreaStart;
            var end = start + comp.workAreaDuration;
            app.beginUndoGroup('自动静帧标记');
            for (var i = 0; i < layers.length; i++) {
                var l = layers[i];
                if (!(l && l.source && l.source instanceof CompItem)) {
                    continue;
                }
                var mk = l.property('Marker') || l.property('ADBE Marker');
                if (!mk) {
                    continue;
                }
                var nk = mk.numKeys || 0;
                if (nk > 0) {
                    continue;
                }
                var li = l.inPoint;
                var lo = l.outPoint;
                var markTime = null;
                if (li >= start && li < end) {
                    markTime = li;
                }
                else if (li < start && lo > start) {
                    markTime = start;
                }
                if (markTime != null) {
                    try {
                        mk.setValueAtTime(markTime, new MarkerValue('Sprite:1;false'));
                    }
                    catch (e2) { }
                }
            }
            app.endUndoGroup();
        }
        catch (e) {
            try { app.endUndoGroup(); } catch (e2) { }
        }
    }
    function exportAction(exportType) {
        var exportOption = {
            exportMp4: winWidgets.exportMp4.value,
            autoCollectExportComp: winWidgets.autoCollectExportComp.value,
            animType: AnimType.WEB,
            exportType: exportType
        };
        if (winWidgets.cocosRadio.value) {
            exportOption.animType = AnimType.COCOS;
        }
        else if (winWidgets.canvasRadio.value) {
            exportOption.animType = AnimType.CANVAS;
        }
        else {
            exportOption.animType = AnimType.WEB;
            var htmlOption = {
                units: [Unit.PX],
                onlyCSS: false,
                recordEachFrame: false,
                atlasShape: AtlasShape.RECTANGLE,
                isEnterAnim: false,
                isLoopAnim: false,
                sizeMultiple: 1
            };
            if (winWidgets.frameAnim.value) {
                htmlOption.onlyCSS = true;
                htmlOption.recordEachFrame = true;
            }
            else if (winWidgets.cssAnim.value) {
                htmlOption.onlyCSS = true;
            }
            if (winWidgets.remRadio.value) {
                htmlOption.units = [Unit.REM];
            }
            else if (winWidgets.rpxRadio.value) {
                htmlOption.units = [Unit.RPX, Unit.PX];
            }
            else if (winWidgets.allRadio.value) {
                htmlOption.units = [Unit.RPX, Unit.REM, Unit.PX];
            }
            if (winWidgets.pixelSquareRadio && winWidgets.pixelSquareRadio.value) {
                htmlOption.atlasShape = AtlasShape.PIXEL_SQUARE;
            }
            else if (winWidgets.rowRadio.value) {
                htmlOption.atlasShape = AtlasShape.ROW;
            }
            else if (winWidgets.columnRadio.value) {
                htmlOption.atlasShape = AtlasShape.COLUMN;
            }
            htmlOption.isEnterAnim = winWidgets.enterCheck.value;
            htmlOption.isLoopAnim = winWidgets.loopCheck.value;
            // 遮罩独立动画（实验）：两个互斥模式，默认都不勾。勾选后遮罩层与被遮罩层解耦（不继承变换、独立动画），
            // 分别走"静态包裹 div + mask-position/size"与"SVG mask + foreignObject"两条输出通道。
            if (winWidgets.matteIndepCheck) { htmlOption.matteIndependent = winWidgets.matteIndepCheck.value; }
            if (winWidgets.matteSvgCheck) { htmlOption.matteSvgMode = winWidgets.matteSvgCheck.value; }
            var sm = 1;
            if (winWidgets.halfPixelCheck.value) {
                sm = 0.5;
            } else if (winWidgets.standardPixelCheck.value) {
                sm = 0.75;
            }
            htmlOption.sizeMultiple = sm;
            exportOption.htmlOption = htmlOption;
            if (!htmlOption.onlyCSS) {
                if (winWidgets.rpxRadio.value) {
                    alert(Utils.err(563, '网页动画中，小程序(rpx)不能使用 曲线动画(JS动画) 导出'));
                    return;
                }
                if (winWidgets.allRadio.value) {
                    htmlOption.units = [Unit.PX, Unit.REM];
                    alert(Utils.err(563, '曲线动画无法导出小程序(rpx)，已自动忽略rpx，仅导出PC(px)和移动(rem)'));
                }
            }
        }
        if (exportOption.exportMp4 && exportOption.exportType != ExportType.SINGLE) {
            alert(Utils.err(564, '批量导出不支持同时导出MP4'));
            return;
        }
        try {
            autoMarkUnmarkedPrecompAsStill();
            exportFiles(exportOption);
        }
        catch (e) {
            if (e instanceof Error) {
                alert(Utils.wrapErr(599, e.description), '发生错误', true);
            }
        }
    }
    winWidgets.btnDeleteUnusedTool.onClick = function () {
        var proj = app.project;
        if (!proj) { alert(Utils.err(550, '未检测到项目')); return; }
        var comp = proj.activeItem;
        if (!(comp && comp instanceof CompItem)) { alert(Utils.err(536, '请打开一个合成')); return; }
        app.beginUndoGroup('删除未使用层');
        function hasChildren(target) {
            for (var i = 1; i <= comp.layers.length; i++) { var l = comp.layer(i); try { if (l.parent === target) return true; } catch (e) { } }
            return false;
        }
        function refersLayerIndexInProperty(p, idx) {
            if (!p) return false;
            try { if (p.propertyValueType && p.propertyValueType === PropertyValueType.LAYER_INDEX) { return p.value === idx; } } catch (e) { }
            if (p.numProperties && p.numProperties > 0) { for (var i = 1; i <= p.numProperties; i++) { if (refersLayerIndexInProperty(p.property(i), idx)) return true; } }
            return false;
        }
        function usedInEffects(target) {
            var idx = target.index;
            for (var i = 1; i <= comp.layers.length; i++) {
                var l = comp.layer(i);
                if (l === target) continue;
                var fx = l.property('ADBE Effect Parade');
                if (!fx) continue;
                for (var j = 1; j <= fx.numProperties; j++) {
                    var eff = fx.property(j);
                    if (refersLayerIndexInProperty(eff, idx)) return true;
                }
            }
            return false;
        }
        function escapeRegExp(s) { return s.replace(/[\-\/\\^$*+?.()|[\]{}]/g, '\\$&'); }
        function usedInExpressions(target) {
            var idx = target.index;
            var nm = target.name;
            var nmEsc = nm ? escapeRegExp(nm) : '';
            var rIdx = new RegExp('thisComp\\.layer\\(\\s*' + idx + '\\s*\\)');
            var rNameD = nm ? new RegExp('thisComp\\.layer\\(\\s*"' + nmEsc + '"\\s*\\)') : null;
            var rNameS = nm ? new RegExp('thisComp\\.layer\\(\\s*\'' + nmEsc + '\'\\s*\\)') : null;
            var rXNameD = nm ? new RegExp('comp\\([^\\)]*\\)\\.layer\\(\\s*"' + nmEsc + '"\\s*\\)') : null;
            var rXNameS = nm ? new RegExp('comp\\([^\\)]*\\)\\.layer\\(\\s*\'' + nmEsc + '\'\\s*\\)') : null;
            var rXIdx = new RegExp('comp\\([^\\)]*\\)\\.layer\\(\\s*' + idx + '\\s*\\)');
            function scanProp(p) {
                if (!p) return false;
                var txt = '';
                try { if (p.expressionEnabled) { txt = p.expression || ''; } } catch (e) { }
                if (txt && txt.length > 0) {
                    if (rIdx.test(txt)) return true;
                    if (rXIdx.test(txt)) return true;
                    if (rNameD && rNameD.test(txt)) return true;
                    if (rNameS && rNameS.test(txt)) return true;
                    if (rXNameD && rXNameD.test(txt)) return true;
                    if (rXNameS && rXNameS.test(txt)) return true;
                }
                var n = p.numProperties || 0;
                for (var i = 1; i <= n; i++) { if (scanProp(p.property(i))) return true; }
                return false;
            }
            for (var i = 1; i <= comp.layers.length; i++) {
                var l = comp.layer(i);
                if (l === target) continue;
                var n = l.numProperties || 0;
                for (var j = 1; j <= n; j++) { if (scanProp(l.property(j))) return true; }
            }
            return false;
        }
        var toDelete = [];
        for (var i = 1; i <= comp.layers.length; i++) {
            var l = comp.layer(i);
            var hidden = false;
            try { hidden = (l.enabled === false); } catch (e) { hidden = false; }
            if (!hidden) continue;
            var usedMatte = false;
            try { usedMatte = (l.isTrackMatte === true); } catch (e2) { usedMatte = false; }
            var child = hasChildren(l);
            var usedTex = usedInEffects(l);
            var usedExpr = usedInExpressions(l);
            if (!(usedMatte || child || usedTex || usedExpr)) toDelete.push(i);
        }
        var doTraverse = !!(winWidgets.chkTraverseTool && winWidgets.chkTraverseTool.value);
        var plan = [];
        if (toDelete.length > 0) { plan.push({ comp: comp, indices: toDelete }); }
        if (doTraverse) {
            function escapeRegExp2(s) { return s.replace(/[\-\/\\^$*+?.()|[\]{}]/g, '\\$&'); }
            function refersLayerIndexInProperty2(p, idx) {
                if (!p) return false;
                try { if (p.propertyValueType && p.propertyValueType === PropertyValueType.LAYER_INDEX) { return p.value === idx; } } catch (e) { }
                var n = p.numProperties || 0;
                for (var i = 1; i <= n; i++) { if (refersLayerIndexInProperty2(p.property(i), idx)) return true; }
                return false;
            }
            function usedInEffects2(compX, target) {
                var idx = target.index;
                for (var i = 1; i <= compX.layers.length; i++) {
                    var l = compX.layer(i);
                    if (l === target) continue;
                    var fx = l.property('ADBE Effect Parade');
                    if (!fx) continue;
                    for (var j = 1; j <= fx.numProperties; j++) {
                        var eff = fx.property(j);
                        if (refersLayerIndexInProperty2(eff, idx)) return true;
                    }
                }
                return false;
            }
            function usedInExpressions2(compX, target) {
                var idx = target.index; var nm = target.name; var nmEsc = nm ? escapeRegExp2(nm) : ''; var cNameEsc = escapeRegExp2(compX.name);
                var rIdx = new RegExp('thisComp\\.layer\\(\\s*' + idx + '\\s*\\)');
                var rNameD = nm ? new RegExp('thisComp\\.layer\\(\\s*"' + nmEsc + '"\\s*\\)') : null;
                var rNameS = nm ? new RegExp('thisComp\\.layer\\(\\s*\'' + nmEsc + '\'\\s*\\)') : null;
                var rXIdx = new RegExp('comp\\(\\s*"' + cNameEsc + '"\\s*\\)\\.layer\\(\\s*' + idx + '\\s*\\)');
                var rXNameD = nm ? new RegExp('comp\\(\\s*"' + cNameEsc + '"\\s*\\)\\.layer\\(\\s*"' + nmEsc + '"\\s*\\)') : null;
                var rXNameS = nm ? new RegExp('comp\\(\\s*"' + cNameEsc + '"\\s*\\)\\.layer\\(\\s*\'' + nmEsc + '\'\\s*\\)') : null;
                function scanPropTxt(p) {
                    if (!p) return false;
                    var txt = '';
                    try { if (p.expressionEnabled) { txt = p.expression || ''; } } catch (e) { }
                    if (txt && txt.length > 0) {
                        if (rIdx.test(txt)) return true;
                        if (rNameD && rNameD.test(txt)) return true;
                        if (rNameS && rNameS.test(txt)) return true;
                        if (rXIdx.test(txt)) return true;
                        if (rXNameD && rXNameD.test(txt)) return true;
                        if (rXNameS && rXNameS.test(txt)) return true;
                    }
                    var n = p.numProperties || 0;
                    for (var i = 1; i <= n; i++) { if (scanPropTxt(p.property(i))) return true; }
                    return false;
                }
                for (var i = 1; i <= compX.layers.length; i++) {
                    var l = compX.layer(i);
                    if (l === target) continue;
                    var n = l.numProperties || 0;
                    for (var j = 1; j <= n; j++) { if (scanPropTxt(l.property(j))) return true; }
                }
                for (var ii = 1; ii <= proj.items.length; ii++) {
                    var it = proj.items[ii];
                    if (!(it && it instanceof CompItem)) continue;
                    var c2 = it;
                    var n2 = c2.layers.length || 0;
                    for (var li = 1; li <= n2; li++) {
                        var ly = c2.layer(li);
                        var np = ly.numProperties || 0;
                        for (var pj = 1; pj <= np; pj++) { if (scanPropTxt(ly.property(pj))) return true; }
                    }
                }
                return false;
            }
            var visited = {}; visited[comp.id] = true;
            function collectChildren(c) {
                var res = []; var seen = {};
                for (var i = 1; i <= c.layers.length; i++) {
                    var s = c.layer(i).source;
                    if (s && s instanceof CompItem) { if (!seen[s.id]) { res.push(s); seen[s.id] = true; } }
                }
                return res;
            }
            function buildDeleteList(compX) {
                var arr = [];
                for (var i = 1; i <= compX.layers.length; i++) {
                    var l = compX.layer(i);
                    var hidden = false; try { hidden = (l.enabled === false); } catch (e) { hidden = false; }
                    if (!hidden) continue;
                    var usedMatte = false; try { usedMatte = (l.isTrackMatte === true); } catch (e2) { usedMatte = false; }
                    var hasChild = (function () { for (var t = 1; t <= compX.layers.length; t++) { var ll = compX.layer(t); try { if (ll.parent === l) return true; } catch (e) { } } return false; })();
                    var usedFx = usedInEffects2(compX, l);
                    var usedExpr = usedInExpressions2(compX, l);
                    if (!(usedMatte || hasChild || usedFx || usedExpr)) arr.push(i);
                }
                return arr;
            }
            function traverseBuild(c) {
                var ch = collectChildren(c);
                for (var i = 0; i < ch.length; i++) {
                    var cc = ch[i]; if (visited[cc.id]) continue; visited[cc.id] = true; var del = buildDeleteList(cc); if (del.length > 0) { plan.push({ comp: cc, indices: del }); } traverseBuild(cc);
                }
            }
            traverseBuild(comp);
        }
        var total = 0; for (var pi = 0; pi < plan.length; pi++) { total += plan[pi].indices.length; }
        if (total === 0) { alert(Utils.err(565, '没有可删除的隐藏层')); app.endUndoGroup(); return; }
        var ok = false;
        try {
            var msg = '将删除 ' + total + ' 个隐藏层，是否继续？\n强烈建议先保存工程文件防止动画丢失' + (doTraverse ? '\n提示：合成较多时遍历会比较慢，请耐心等待' : '');
            ok = confirm(msg);
        }
        catch (e) { ok = false; }
        if (!ok) { app.endUndoGroup(); return; }
        for (var pj = 0; pj < plan.length; pj++) { var entry = plan[pj]; entry.indices.sort(function (a, b) { return b - a; }); for (var kk = 0; kk < entry.indices.length; kk++) { try { entry.comp.layer(entry.indices[kk]).remove(); } catch (e) { } } }
        app.endUndoGroup();
    };
    var savedAnchorData = null;
    function getActiveCompOrNull() {
        var comp = app.project.activeItem;
        if (!(comp && comp instanceof CompItem)) {
            alert(Utils.err(536, '请打开一个合成'));
            return null;
        }
        return comp;
    }
    function getSelectedLayersOrNull(comp) {
        var layers = comp.selectedLayers;
        if (!layers || layers.length === 0) {
            alert(Utils.err(552, '请先选中一个图层'));
            return null;
        }
        return layers;
    }
    function setAnchorPointWithOffset(theLayer, newAnchor, curTime) {
        if (theLayer.anchorPoint.isTimeVarying) {
            theLayer.anchorPoint.setValueAtTime(curTime, newAnchor);
        }
        else {
            var curAnchor = theLayer.anchorPoint.value;
            var scaleX = theLayer.scale.value[0] / 100;
            var scaleY = theLayer.scale.value[1] / 100;
            var xMove = (newAnchor[0] - curAnchor[0]) * scaleX;
            var yMove = (newAnchor[1] - curAnchor[1]) * scaleY;
            var posEx = false;
            if (theLayer.position.expressionEnabled) {
                theLayer.position.expressionEnabled = false;
                posEx = true;
            }
            var dupLayer = theLayer.duplicate();
            var oldParent = theLayer.parent;
            dupLayer.moveToEnd();
            if (dupLayer.scale.isTimeVarying) {
                dupLayer.scale.setValueAtTime(curTime, [100, 100]);
            }
            else {
                dupLayer.scale.setValue([100, 100]);
            }
            theLayer.parent = dupLayer;
            theLayer.anchorPoint.setValue(newAnchor);
            if (theLayer.position.isTimeVarying) {
                var numKeys = theLayer.position.numKeys;
                for (var k = 1; k <= numKeys; k++) {
                    var curPos = theLayer.position.keyValue(k);
                    curPos[0] += xMove;
                    curPos[1] += yMove;
                    theLayer.position.setValueAtKey(k, curPos);
                }
            }
            else {
                var curPos = theLayer.position.value;
                theLayer.position.setValue([curPos[0] + xMove, curPos[1] + yMove, curPos[2] || 0]);
            }
            theLayer.parent = oldParent;
            if (posEx) {
                theLayer.position.expressionEnabled = true;
            }
            dupLayer.remove();
        }
    }
    function setAnchorPosition(xRatio, yRatio) {
        var comp = getActiveCompOrNull();
        if (!comp)
            return;
        var layers = getSelectedLayersOrNull(comp);
        if (!layers)
            return;
        app.beginUndoGroup('设置锚点位置');
        var curTime = comp.time;
        for (var num = 0; num < layers.length; num++) {
            var theLayer = layers[num];
            var rect = theLayer.sourceRectAtTime(curTime, false);
            var x = rect.left + rect.width * xRatio;
            var y = rect.top + rect.height * yRatio;
            setAnchorPointWithOffset(theLayer, [x, y], curTime);
        }
        app.endUndoGroup();
    }
    function extractAnchorPoint() {
        var comp = getActiveCompOrNull();
        if (!comp)
            return;
        var layers = getSelectedLayersOrNull(comp);
        if (!layers)
            return;
        var theLayer = layers[0];
        var curTime = comp.time;
        var anchorValue = theLayer.anchorPoint.isTimeVarying ? theLayer.anchorPoint.valueAtTime(curTime, false) : theLayer.anchorPoint.value;
        savedAnchorData = {
            anchorPoint: [anchorValue[0], anchorValue[1]],
            layerName: theLayer.name
        };
        alert(Utils.err(590, "已提取锚点: [".concat(Math.round(anchorValue[0]), ", ").concat(Math.round(anchorValue[1]), "]\n来自图层: ").concat(theLayer.name)));
    }
    function applyAnchorPoint() {
        if (!savedAnchorData) {
            alert(Utils.err(591, '请先提取一个锚点'));
            return;
        }
        var comp = getActiveCompOrNull();
        if (!comp)
            return;
        var layers = getSelectedLayersOrNull(comp);
        if (!layers)
            return;
        app.beginUndoGroup('应用锚点');
        var curTime = comp.time;
        for (var num = 0; num < layers.length; num++) {
            var theLayer = layers[num];
            setAnchorPointWithOffset(theLayer, savedAnchorData.anchorPoint, curTime);
        }
        app.endUndoGroup();
    }
    winWidgets.btnAnchorTL.onClick = function () { setAnchorPosition(0, 0); };
    winWidgets.btnAnchorTC.onClick = function () { setAnchorPosition(0.5, 0); };
    winWidgets.btnAnchorTR.onClick = function () { setAnchorPosition(1, 0); };
    winWidgets.btnAnchorML.onClick = function () { setAnchorPosition(0, 0.5); };
    winWidgets.btnAnchorMC.onClick = function () { setAnchorPosition(0.5, 0.5); };
    winWidgets.btnAnchorMR.onClick = function () { setAnchorPosition(1, 0.5); };
    winWidgets.btnAnchorBL.onClick = function () { setAnchorPosition(0, 1); };
    winWidgets.btnAnchorBC.onClick = function () { setAnchorPosition(0.5, 1); };
    winWidgets.btnAnchorBR.onClick = function () { setAnchorPosition(1, 1); };
    winWidgets.btnAnchorExtract.onClick = extractAnchorPoint;
    winWidgets.btnAnchorApply.onClick = applyAnchorPoint;
}
function exportFiles(exportOption) {
    // 每次顶层导出从干净缓存开始：HTML 导出的节点命名表/已导出图片表是模块级常驻缓存，
    // 不复位会让第二次导出的节点名整体顺延、图片全被判为"已导出"而不再产出（见 resetHtmlExportCaches）。
    try {
        if (typeof AEObject !== "undefined" && AEObject && typeof AEObject.resetHtmlExportCaches === "function") {
            AEObject.resetHtmlExportCaches();
        }
    }
    catch (eResetCaches) { }
    var exportFilesArray = [];
    if (exportOption.exportType != ExportType.SINGLE) {
        var compItems = [];
        if (exportOption.exportType == ExportType.MULTI_IN_PROJECT) {
            if (app.project.activeItem != null || app.project.selection.length <= 1) {
                throw new Error(Utils.err(566, '批量导出必须在项目窗口内选择多个需要导出的合成'));
            }
            for (var _i = 0, _a = app.project.selection; _i < _a.length; _i++) {
                var item = _a[_i];
                if (!(item instanceof CompItem)) {
                    throw new Error(Utils.err(567, "\u6279\u91CF\u5BFC\u51FA\u53EA\u652F\u6301\u5728\u9879\u76EE\u7A97\u53E3\u5185\u9009\u62E9\u5408\u6210\uFF0C ".concat(item.name, " \u4E0D\u662F\u5408\u6210\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9")));
                }
            }
            for (var _b = 0, _c = app.project.selection; _b < _c.length; _b++) {
                var compItem = _c[_b];
                if (compItem instanceof CompItem) {
                    compItems.push(compItem);
                }
            }
        }
        else if (exportOption.exportType == ExportType.MULTI_IN_COMPOUND) {
            var selectedLayers = AEUtils.getSelectedLayersFromCompound();
            for (var i = 0; i < selectedLayers.length; i++) {
                var layer = selectedLayers[i];
                if (layer.source instanceof CompItem) {
                    compItems.push(layer.source);
                }
            }
        }
        var customName2RowName = {};
        for (var _d = 0, compItems_1 = compItems; _d < compItems_1.length; _d++) {
            var compItem = compItems_1[_d];
            var customName_1 = Utils.convertNameToNormal(compItem.name);
            if (customName_1 in customName2RowName) {
                throw new Error(Utils.err(568, "\u6709\u4E24\u4E2A\u5408\u6210\u7684\u2018\u6E90\u540D\u5B57\u2019\u53BB\u9664\u7279\u6B8A\u7B26\u53F7\u8F6C\u6210\u62FC\u97F3\u540E\u540D\u5B57\u76F8\u540C\uFF0C\u8BF7\u4FEE\u6539\u6E90\u540D\u5B57\uFF1A\"".concat(compItem.name, "\", \"").concat(customName2RowName[customName_1], "\"")));
            }
            else {
                customName2RowName[customName_1] = compItem.name;
            }
        }
        for (var _e = 0, compItems_2 = compItems; _e < compItems_2.length; _e++) {
            var compItem = compItems_2[_e];
            var customName_2 = Utils.convertNameToNormal(compItem.name);
            if (exportOption.htmlOption) {
                if (exportOption.exportType == ExportType.MULTI_IN_PROJECT) {
                    exportHtmlFiles(compItem, false, exportOption.htmlOption, exportFilesArray, customName_2, customName_2);
                }
                else {
                    exportHtmlFiles(compItem, false, exportOption.htmlOption, exportFilesArray, '', customName_2);
                }
            }
            else {
                if (exportOption.exportType == ExportType.MULTI_IN_PROJECT) {
                    exportJsonFiles(compItem, 0, false, exportFilesArray, customName_2, customName_2, exportOption.animType == AnimType.COCOS);
                }
                else {
                    exportJsonFiles(compItem, 0, false, exportFilesArray, '', customName_2, exportOption.animType == AnimType.COCOS);
                }
            }
        }
    }
    else {
        var mainComp = app.project.activeItem;
        if (mainComp == null) {
            throw new Error(Utils.err(569, '请先确保AE文件已打开并且需要导出的合层窗口处于选中状态'));
        }
        if (!(mainComp instanceof CompItem) || mainComp.selectedLayers.length == 0) {
            throw new Error(Utils.err(570, '请先选中需要导出的图层'));
        }
        if (exportOption.htmlOption) {
            exportHtmlFiles(mainComp, true, exportOption.htmlOption, exportFilesArray, '', 'code');
        }
        else {
            exportJsonFiles(mainComp, 0, true, exportFilesArray, '', '', exportOption.animType == AnimType.COCOS);
        }
    }
    var userSelectPath = File.saveDialog('选择保存路径，文件名不建议使用中文或特殊字符', exportOption.animType == AnimType.WEB ? '*.html' : '*.json');
    if (!userSelectPath) {
        return;
    }
    var exportFolderParent = userSelectPath.parent;
    var exportFolderParentPath = exportFolderParent.fullName;
    var customName = getCatalogueCustomName(exportFolderParentPath, userSelectPath.displayName, '批量动画');
    var exportFolderPath = exportFolderParentPath + '/' + customName;
    switch (exportOption.animType) {
        case Types.AnimType.WEB:
            exportFolderPath += '_web';
            break;
        case Types.AnimType.COCOS:
            exportFolderPath += '_cocos';
            break;
        case Types.AnimType.CANVAS:
            exportFolderPath += '_canvas';
            break;
    }
    if (exportOption.animType == AnimType.WEB && exportOption.htmlOption) {
        var sizeMultiple = exportOption.htmlOption.sizeMultiple;
        if (sizeMultiple === 0.5 || sizeMultiple === 0.75) {
            exportFolderPath += '_' + sizeMultiple + 'X';
        }
    }
    var exportFolder = Utils.createFolder(exportFolderPath);
    var exportPath = exportFolder.fullName;
    for (var _f = 0, exportFilesArray_1 = exportFilesArray; _f < exportFilesArray_1.length; _f++) {
        var exportFile = exportFilesArray_1[_f];
        exportFile.exportFiles(exportPath, customName);
    }
    for (var _g = 0, exportFilesArray_2 = exportFilesArray; _g < exportFilesArray_2.length; _g++) {
        var exportFile = exportFilesArray_2[_g];
        exportFile.exportImages(exportPath);
        if (exportOption.exportMp4) {
            exportFile.exportMp4(exportPath);
        }
    }
    try {
        var projFile = app.project.file;
        var projName = projFile ? projFile.displayName : '未保存工程';
        var projPath = projFile ? projFile.fullName : '未保存';
        var timeStr = Utils.formatDateTime(new Date());
        var compPathsDic = {};
        var compPathsArr = [];
        for (var i = 0; i < exportFilesArray.length; i++) {
            var mc = exportFilesArray[i].mainComp;
            if (mc && mc instanceof CompItem) {
                var p = exportOption.autoCollectExportComp ? ('AEtool导出记录/' + mc.name) : Utils.getItemHierarchyPath(mc);
                if (!compPathsDic[p]) { compPathsDic[p] = true; compPathsArr.push(p); }
            }
        }
        var exportedCompInfo = compPathsArr.length > 0 ? compPathsArr.join('; ') : ((app.project.activeItem && app.project.activeItem instanceof CompItem) ? (exportOption.autoCollectExportComp ? ('AEtool导出记录/' + app.project.activeItem.name) : Utils.getItemHierarchyPath(app.project.activeItem)) : '未知');
        var content = 'AE工程：' + projName + ' | 路径：' + projPath + ' | 导出时间：' + timeStr + '    由于会导出后保存，所以AE工程名和图层可能不准确，请自行判断和搜索' + '\n' + '导出合成位置：' + exportedCompInfo;
        var sizeMultiple = exportOption && exportOption.htmlOption ? exportOption.htmlOption.sizeMultiple : 1;
        if (sizeMultiple === 0.5 || sizeMultiple === 0.75) {
            content += '\n' + ('该动画使用' + sizeMultiple + '倍导出');
        }
        var supportedBlendModes = ['plus-lighter', 'overlay', 'multiply', 'screen', 'color-dodge'];
        var blendModes = {};
        function isSupportedBlendMode(mode) {
            for (var i = 0; i < supportedBlendModes.length; i++) {
                if (supportedBlendModes[i] === mode) {
                    return true;
                }
            }
            return false;
        }
        function collectBlendModes(layerInfos) {
            for (var i = 0; i < layerInfos.length; i++) {
                var layerInfo = layerInfos[i];
                if (layerInfo.layerObj && layerInfo.layerObj.blendingMode) {
                    var mode = String(layerInfo.layerObj.blendingMode).toLowerCase();
                    if (isSupportedBlendMode(mode)) {
                        blendModes[mode] = true;
                    }
                }
                if (layerInfo.subLayers && layerInfo.subLayers.length > 0) {
                    collectBlendModes(layerInfo.subLayers);
                }
            }
        }
        for (var i = 0; i < exportFilesArray.length; i++) {
            var exportFile = exportFilesArray[i];
            if (exportFile.validLayerInfos && exportFile.validLayerInfos.length > 0) {
                collectBlendModes(exportFile.validLayerInfos);
            }
        }
        var blendList = [];
        for (var i = 0; i < supportedBlendModes.length; i++) {
            var key = supportedBlendModes[i];
            if (blendModes[key]) {
                blendList.push(key);
            }
        }
        content += '\n' + ('特殊叠加模式：' + (blendList.length > 0 ? ('包含 ' + blendList.join(', ')) : '无'));
        Utils.saveStringToFile(exportPath + '/导出记录.txt', content);
    } catch (e) {}
    if (exportOption.autoCollectExportComp) {
        try {
            var proj = app.project;
            var compToMove = proj.activeItem;
            if (compToMove && compToMove instanceof CompItem) {
                var root = proj.rootFolder;
                var dest = null;
                for (var i = 1; i <= proj.items.length; i++) {
                    var it = proj.items[i];
                    if (it instanceof FolderItem && it.name === 'AEtool导出记录' && it.parentFolder === root) { dest = it; break; }
                }
                if (!dest) {
                    dest = proj.items.addFolder('AEtool导出记录');
                    dest.parentFolder = root;
                }
                compToMove.parentFolder = dest;
            }
        } catch (e) {}
    }
    exportFolder.execute();
}
function exportHtmlFiles(mainComp, onlySelectedLayers, htmlOption, exportFilesArray, folderName, customName) {
    if (htmlOption.units.length > 0) {
        for (var _i = 0, _a = htmlOption.units; _i < _a.length; _i++) {
            var unit = _a[_i];
            var tempPath = "".concat(customName, "_").concat(getUnitString(unit));
            if (folderName.length > 0) {
                tempPath = "".concat(folderName, "/").concat(tempPath);
            }
            var exportHtml = new ExportHtmlFiles(mainComp, onlySelectedLayers, htmlOption, unit, tempPath, customName);
            exportFilesArray.push(exportHtml);
        }
    }
}
function getUnitString(unit) {
    if (unit == Unit.REM) {
        return 'rem';
    }
    else if (unit == Unit.RPX) {
        return 'rpx';
    }
    else {
        return 'px';
    }
}
function exportJsonFiles(mainComp, compIndex, onlySelectedLayers, exportFilesArray, folderName, customName, isCocos) {
    var compName = compIndex == 0 ? customName : customName + '_' + compIndex;
    var exportJsonFiles = new ExportJsonFiles(mainComp, onlySelectedLayers, folderName, compName, isCocos);
    exportFilesArray.push(exportJsonFiles);
}
function getCatalogueCustomName(path, displayName, compName) {
    var customName = displayName.substr(0, displayName.lastIndexOf('.'));
    if (customName == 'c') {
        var index = 0;
        while (true) {
            customName = index == 0 ? compName : compName + '(' + index + ')';
            var tempFolder = new Folder(path + '/' + customName);
            if (tempFolder.exists) {
                index++;
            }
            else {
                break;
            }
        }
    }
    return customName;
}
function checkVersion() {
    if (hasCheckedVersion) {
        return true;
    }
    hasCheckedVersion = true;
    try {
        var data = $http({
            method: 'GET',
            url: 'http://leihuo.res.netease.com/xt/ae-tools/ae_tools_version.json'
        });
        var versionData = data.payload;
        if (versionData && versionData.version != VERSION_STRING) {
            var webVersion = versionData.version.substring(1).split('.');
            var localVersion = VERSION_STRING.substring(1).split('.');
            for (var i = 0; i < webVersion.length; i++) {
                if (parseInt(webVersion[i]) < parseInt(localVersion[i])) {
                    return true;
                }
            }
            versionDialog = showVersionDialog(versionData.version, versionData.url);
            versionDialog.show();
            return false;
        }
    }
    catch (e) {
        if (typeof e == 'string') {
            alert(Utils.err(571, '检查版本失败：' + e), '发生错误', true);
            return false;
        }
        else if (e instanceof Error) {
            alert(Utils.err(572, '检查版本失败：' + e.description), '发生错误', true);
            return false;
        }
    }
    return true;
}
function scaleHalfToImage() {
    try {
        var layers = AEUtils.getSelectedLayersFromCompound();
        for (var i = 0; i < layers.length; i++) {
            var selectedLayer = layers[i];
            AEUtils.scaleLayerSourceIntoImage(selectedLayer, 0.5);
        }
    }
    catch (e) {
        if (e instanceof Error) {
            alert(Utils.wrapErr(599, e.description), '发生错误', true);
        }
    }
}
function scaleHalfToCompound() {
    try {
        var layers = AEUtils.getSelectedLayersFromCompound();
        for (var i = 0; i < layers.length; i++) {
            AEUtils.scaleLayerIntoLayer(layers[i], 0.5);
        }
    }
    catch (e) {
        if (e instanceof Error) {
            alert(Utils.wrapErr(599, e.description), '发生错误', true);
        }
    }
}
function addMarkerUseEmptyMarkers(unExport, loopSprite) {
    try {
        var layers = AEUtils.getSelectedLayersFromCompound();
        if (layers.length == 0) {
            alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
            return;
        }
        var mainComp = app.project.activeItem;
        if (mainComp && mainComp instanceof CompItem) {
            for (var i = 0; i < layers.length; i++) {
                var _a = AEUtils.getSpriteMarkerInfo(mainComp, layers[i], unExport), markerInsertTime = _a.markerInsertTime, markerString = _a.markerString;
                AEUtils.addMarker(markerInsertTime, layers[i], "Sprite:".concat(markerString, ";").concat(loopSprite));
            }
        }
    }
    catch (e) {
        if (e instanceof Error) {
            alert(Utils.wrapErr(599, e.description), '发生错误', true);
        }
    }
}
function addJsonLoopMarkerButton(isStart) {
    try {
        var layers = AEUtils.getSelectedLayersFromCompound();
        if (layers.length == 0) {
            alert(Utils.err(532, 'bro，你没有选择需要标记的合成（形状和文字啥的也不算哦~）'));
            return;
        }
        var mainComp = app.project.activeItem;
        if (mainComp && mainComp instanceof CompItem) {
            var time = mainComp.time;
            for (var i = 0; i < layers.length; i++) {
                var layer = layers[i];
                var startTime = Number.NaN;
                var endTime = Number.NaN;
                for (var j = layer.marker.numKeys; j > 0; j--) {
                    var marker = layer.marker.keyValue(j);
                    if (marker.comment == 'Loop:Start') {
                        startTime = layer.marker.keyTime(j);
                    }
                    else if (marker.comment == 'Loop:End') {
                        endTime = layer.marker.keyTime(j);
                    }
                }
                if (isStart) {
                    if (isNaN(startTime)) {
                        if (time < layer.inPoint || time > layer.outPoint) {
                            throw new Error(Utils.err(573, layer.name + ' 图层的开始标记必须添加在条内'));
                        }
                    }
                    else {
                        throw new Error(Utils.err(574, layer.name + ' 图层已经存在开始标记，如果要改变位置直接拖动即可'));
                    }
                    AEUtils.addMarker(time, layer, 'Loop:Start');
                }
                else {
                    if (isNaN(startTime)) {
                        throw new Error(Utils.err(575, layer.name + ' 图层还没添加开始标记'));
                    }
                    else {
                        if (time <= startTime) {
                            throw new Error(Utils.err(576, layer.name + ' 图层的结束标记必须添加在开始标记的右侧'));
                        }
                        else if (time <= layer.outPoint) {
                            throw new Error(Utils.err(577, layer.name + ' 图层的结束标记必须添加在条外，否则没有必要添加循环标记了'));
                        }
                    }
                    var myMarker = new MarkerValue('Loop:End');
                    layer.marker.setValueAtTime(time, myMarker);
                }
            }
        }
    }
    catch (e) {
        if (e instanceof Error) {
            alert(Utils.wrapErr(599, e.description), '发生错误', true);
        }
    }
}
var $http = (function () {
    return function (config) {
        var url = /^(.*):\/\/([A-Za-z0-9\-\.]+):?([0-9]+)?(.*)$/.exec(config.url);
        if (url == null) {
            throw Utils.err(582, 'unable to parse URL');
        }
        url = {
            scheme: url[1],
            host: url[2],
            port: url[3] || (url[1] == 'https' ? 443 : 80),
            path: url[4]
        };
        if (url.scheme != 'http') {
            throw Utils.err(583, "non-http url's not supported yet!");
        }
        var s = new Socket();
        if (!s.open(url.host + ':' + url.port, 'binary')) {
            throw Utils.err(584, "can't connect to " + url.host + ':' + url.port);
        }
        var method = config.method || 'GET';
        var request = method + ' ' + url.path + ' HTTP/1.0\r\nConnection: close\r\nHost: ' + url.host;
        var header;
        if (config.payload) {
            if (typeof config.payload === 'object') {
                config.payload = JSON.stringify(config.payload);
                (config.headers = config.headers || {})['Content-Type'] = 'application/json';
            }
            ;
            (config.headers = config.headers || {})['Content-Length'] = config.payload.length;
        }
        for (header in config.headers || {}) {
            request += '\r\n' + header + ': ' + config.headers[header];
        }
        s.write(request + '\r\n\r\n');
        if (config.payload) {
            s.write(config.payload);
        }
        var data, response, payload, http = {};
        data = s.read();
        while (!s.eof) {
            data += s.read();
        }
        var response = data.indexOf('\r\n\r\n');
        if (response == -1) {
            throw Utils.err(585, 'No HTTP payload found in the response!');
        }
        payload = data.substr(response + 4);
        response = data.substr(0, response);
        var http = /^HTTP\/([\d\.?]+) (\d+) (.*)\r/.exec(response), header;
        if (http == null) {
            throw Utils.err(585, 'No HTTP payload found in the response!');
        }
        http = {
            ver: Number(http[1]),
            status: Number(http[2]),
            statusMessage: http[3],
            headers: {}
        };
        var httpregex = /(.*): (.*)\r/g;
        while ((header = httpregex.exec(response))) {
            http.headers[header[1]] = header[2];
        }
        var contenttype = (http.headers['Content-Type'] || http.headers['content-type'] || '').split(';');
        var charset = config.charset || (contenttype[1] ? /charset=(.*)/.exec(contenttype[1])[1] : null);
        if (charset)
            payload = payload.toString(charset);
        contenttype = contenttype[0];
        if (config.forcejson || contenttype == 'application/json') {
            http.payload = JSON.parse(payload);
        }
        else {
            http.payload = payload;
        }
        return http;
    };
})();
var JSON;
if (!JSON) {
    JSON = {};
}
;
(function () {
    'use strict';
    function f(n) {
        return n < 10 ? '0' + n : n;
    }
    if (typeof Date.prototype.toJSON !== 'function') {
        Date.prototype.toJSON = function (key) {
            return isFinite(this.valueOf())
                ? this.getUTCFullYear() +
                    '-' +
                    f(this.getUTCMonth() + 1) +
                    '-' +
                    f(this.getUTCDate()) +
                    'T' +
                    f(this.getUTCHours()) +
                    ':' +
                    f(this.getUTCMinutes()) +
                    ':' +
                    f(this.getUTCSeconds()) +
                    'Z'
                : null;
        };
        String.prototype.toJSON =
            Number.prototype.toJSON =
                Boolean.prototype.toJSON =
                    function (key) {
                        return this.valueOf();
                    };
    }
    var cx = /[\u0000\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g, escapable = /[\\\"\x00-\x1f\x7f-\x9f\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g, gap, indent, meta = {
        '\b': '\\b',
        '\t': '\\t',
        '\n': '\\n',
        '\f': '\\f',
        '\r': '\\r',
        '"': '\\"',
        '\\': '\\\\'
    }, rep;
    function quote(string) {
        escapable.lastIndex = 0;
        return escapable.test(string)
            ? '"' +
                string.replace(escapable, function (a) {
                    var c = meta[a];
                    return typeof c === 'string' ? c : '\\u' + ('0000' + a.charCodeAt(0).toString(16)).slice(-4);
                }) +
                '"'
            : '"' + string + '"';
    }
    function str(key, holder) {
        var i, k, v, length, mind = gap, partial, value = holder[key];
        if (value && typeof value === 'object' && typeof value.toJSON === 'function') {
            value = value.toJSON(key);
        }
        if (typeof rep === 'function') {
            value = rep.call(holder, key, value);
        }
        switch (typeof value) {
            case 'string':
                return quote(value);
            case 'number':
                return isFinite(value) ? String(value) : 'null';
            case 'boolean':
            case 'null':
                return String(value);
            case 'object':
                if (!value) {
                    return 'null';
                }
                gap += indent;
                partial = [];
                if (Object.prototype.toString.apply(value) === '[object Array]') {
                    length = value.length;
                    for (i = 0; i < length; i += 1) {
                        partial[i] = str(i, value) || 'null';
                    }
                    v =
                        partial.length === 0
                            ? '[]'
                            : gap
                                ? '[\n' + gap + partial.join(',\n' + gap) + '\n' + mind + ']'
                                : '[' + partial.join(',') + ']';
                    gap = mind;
                    return v;
                }
                if (rep && typeof rep === 'object') {
                    length = rep.length;
                    for (i = 0; i < length; i += 1) {
                        if (typeof rep[i] === 'string') {
                            k = rep[i];
                            v = str(k, value);
                            if (v) {
                                partial.push(quote(k) + (gap ? ': ' : ':') + v);
                            }
                        }
                    }
                }
                else {
                    for (k in value) {
                        if (Object.prototype.hasOwnProperty.call(value, k)) {
                            v = str(k, value);
                            if (v) {
                                partial.push(quote(k) + (gap ? ': ' : ':') + v);
                            }
                        }
                    }
                }
                v =
                    partial.length === 0
                        ? '{}'
                        : gap
                            ? '{\n' + gap + partial.join(',\n' + gap) + '\n' + mind + '}'
                            : '{' + partial.join(',') + '}';
                gap = mind;
                return v;
        }
    }
    if (typeof JSON.stringify !== 'function') {
        JSON.stringify = function (value, replacer, space) {
            var i;
            gap = '';
            indent = '';
            if (typeof space === 'number') {
                for (i = 0; i < space; i += 1) {
                    indent += ' ';
                }
            }
            else if (typeof space === 'string') {
                indent = space;
            }
            rep = replacer;
            if (replacer &&
                typeof replacer !== 'function' &&
                (typeof replacer !== 'object' || typeof replacer.length !== 'number')) {
                throw new Error(Utils.err(580, 'JSON.stringify'));
            }
            return str('', {
                '': value
            });
        };
    }
    if (typeof JSON.parse !== 'function') {
        JSON.parse = function (text, reviver) {
            var j;
            function walk(holder, key) {
                var k, v, value = holder[key];
                if (value && typeof value === 'object') {
                    for (k in value) {
                        if (Object.prototype.hasOwnProperty.call(value, k)) {
                            v = walk(value, k);
                            if (v !== undefined) {
                                value[k] = v;
                            }
                            else {
                                delete value[k];
                            }
                        }
                    }
                }
                return reviver.call(holder, key, value);
            }
            text = String(text);
            cx.lastIndex = 0;
            if (cx.test(text)) {
                text = text.replace(cx, function (a) {
                    return '\\u' + ('0000' + a.charCodeAt(0).toString(16)).slice(-4);
                });
            }
            if (/^[\],:{}\s]*$/.test(text
                .replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, '@')
                .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, ']')
                .replace(/(?:^|:|,)(?:\s*\[)+/g, ''))) {
                j = eval('(' + text + ')');
                return typeof reviver === 'function'
                    ? walk({
                        '': j
                    }, '')
                    : j;
            }
            throw new SyntaxError(Utils.err(581, 'JSON.parse'));
        };
    }
})();
_pystr = [
    '阿啊呵腌吖锕啊呵嗄啊呵啊呵阿啊呵',
    '哀挨埃唉哎捱锿呆挨癌皑捱矮哎蔼霭嗳爱碍艾唉哎隘暧嗳瑷嗌嫒砹',
    '安谙鞍氨庵桉鹌广厂俺铵揞埯案按暗岸黯胺犴',
    '肮昂盎',
    '熬凹熬敖嚣嗷鏖鳌翱獒聱螯廒遨袄拗媪奥澳傲懊坳拗骜岙鏊',
    '八吧巴叭芭扒疤笆粑岜捌八拔跋茇菝魃把靶钯把爸罢霸坝耙灞鲅吧罢',
    '掰白百摆伯柏佰捭败拜呗稗',
    '般班搬斑颁扳瘢癍版板阪坂钣舨办半伴扮瓣拌绊',
    '帮邦浜梆膀榜绑棒膀傍磅谤镑蚌蒡',
    '包胞炮剥褒苞孢煲龅薄雹保宝饱堡葆褓鸨报暴抱爆鲍曝刨瀑豹趵',
    '背悲杯碑卑陂埤萆鹎北被备背辈倍贝蓓惫悖狈焙邶钡孛碚褙鐾鞴臂呗',
    '奔贲锛本苯畚奔笨夯坌',
    '崩绷嘣甭绷绷蹦迸甏泵蚌',
    '逼鼻荸比笔彼鄙匕俾妣吡秕舭必毕币秘避闭壁臂弊辟碧拂毙蔽庇璧敝泌陛弼篦婢愎痹铋裨濞髀庳毖滗蓖埤芘嬖荜贲畀萆薜筚箅哔襞跸狴',
    '编边鞭砭煸蝙笾鳊贬扁匾碥窆褊便变遍辩辨辫卞苄汴忭弁缏边',
    '标彪勺镖膘骠镳杓飚飑飙瘭髟表裱婊鳔',
    '憋瘪鳖别蹩瘪别',
    '宾滨彬斌缤濒槟傧玢豳镔鬓殡摈膑髌',
    '并兵冰槟饼屏丙柄秉炳禀邴并病摒',
    '般波播拨剥玻饽菠钵趵百博伯勃薄泊柏驳魄脖搏膊舶礴帛铂箔渤钹孛亳鹁踣簸跛薄柏簸掰擘檗卜啵',
    '逋晡钸不醭补捕堡卜哺卟不部布步怖簿埔埠瓿钚',
    '擦拆嚓礤',
    '猜才财材裁采彩踩睬采菜蔡',
    '参餐骖残惭蚕惨黪惨灿掺璨孱粲',
    '苍仓沧舱伧藏',
    '操糙曹槽嘈漕螬艚草',
    '策测侧厕册恻',
    '参岑涔',
    '噌层蹭',
    '差插叉碴喳嚓杈馇锸查察茶叉茬碴楂猹搽槎檫叉衩镲差刹叉诧岔衩杈汊姹',
    '差拆钗柴豺侪虿瘥',
    '搀掺觇单缠禅蝉馋潺蟾婵谗廛孱镡澶躔产铲阐谄冁蒇骣颤忏羼',
    '昌娼猖伥阊菖鲳长场常尝肠偿倘裳嫦徜苌场厂敞氅昶惝唱畅倡怅鬯',
    '超抄吵钞绰剿焯怊朝潮嘲巢晁炒吵耖',
    '车砗尺扯彻撤澈掣坼',
    '郴琛嗔抻陈沉晨沈尘臣辰橙忱谌宸碜称趁衬秤谶榇龀伧',
    '称撑秤瞠噌铛柽蛏成城程承诚盛乘呈惩澄橙丞埕枨塍铖裎酲逞骋裎称秤',
    '吃痴哧嗤蚩笞鸱媸螭眵魑持迟池驰匙弛踟墀茌篪坻尺齿耻侈褫豉赤斥翅啻炽敕叱饬傺彳瘛',
    '冲充涌憧忡艟舂茺种重崇虫宠冲铳',
    '抽瘳愁仇筹酬绸踌惆畴稠帱俦雠丑瞅臭',
    '出初樗除厨躇橱雏锄蜍刍滁蹰处楚储础杵褚楮处触畜矗怵搐绌黜亍憷',
    '揣搋揣揣啜踹嘬膪',
    '穿川巛氚传船遄椽舡喘舛串钏',
    '创窗疮床幢闯创怆',
    '吹炊垂锤捶陲椎槌棰',
    '春椿蝽纯唇醇淳鹑莼蠢',
    '戳踔绰啜辍龊',
    '差刺疵呲词辞慈磁瓷兹茨雌祠茈鹚糍此次刺赐伺',
    '从匆聪葱囱苁骢璁枞从丛琮淙',
    '凑楱辏腠',
    '粗徂殂促簇醋卒猝蹴蹙蔟酢',
    '蹿撺汆镩攒窜篡爨',
    '衰催摧崔隹榱璀脆粹萃翠瘁悴淬毳啐',
    '村皴存蹲忖寸',
    '搓撮磋蹉嵯矬痤瘥鹾撮脞错措挫厝锉',
    '答搭嗒耷褡哒打达答瘩沓鞑怛笪靼妲打大塔疸',
    '待呆呔逮歹傣大代带待戴袋贷逮殆黛怠玳岱迨骀绐埭甙',
    '单担丹耽眈殚箪儋瘅聃郸担胆掸赕疸瘅但担弹淡旦蛋诞惮啖澹氮萏瘅',
    '当裆铛党挡谠当荡档挡宕菪凼砀',
    '刀叨忉氘叨导倒岛蹈捣祷到道倒悼盗稻焘帱纛',
    '得德锝的地得底',
    '得',
    '登灯蹬噔簦等戥邓凳瞪澄蹬磴镫嶝',
    '提低滴堤嘀氐镝羝的敌迪笛涤嘀狄嫡翟荻籴觌镝底抵诋邸砥坻柢氐骶的地第帝弟递蒂缔谛睇棣娣碲绨',
    '嗲',
    '颠滇掂癫巅点典碘踮丶电店甸淀垫殿奠惦佃玷簟坫靛钿癜阽',
    '雕刁凋叼貂碉鲷鸟调掉吊钓铫铞',
    '爹跌踮叠迭碟谍蝶喋佚牒耋蹀堞瓞揲垤鲽',
    '丁盯钉叮町酊疔仃耵玎顶鼎酊定订钉铤腚锭碇啶',
    '丢铥',
    '东冬咚岽氡鸫懂董硐动洞冻栋恫侗垌峒胨胴硐',
    '都兜蔸篼斗抖陡蚪读斗豆逗窦痘',
    '都督嘟读独顿毒渎牍犊黩髑椟肚睹堵赌笃度渡肚杜妒镀芏蠹',
    '端短断段锻缎煅椴簖',
    '堆对队兑敦碓憝怼镦',
    '吨敦蹲墩礅镦盹趸顿盾钝炖遁沌囤砘',
    '多咄哆掇裰度夺踱铎朵躲垛哚缍舵堕跺剁惰垛驮沲柁',
    '阿婀屙额俄哦鹅娥峨蛾讹莪锇恶恶饿扼愕遏噩呃厄鄂轭颚鳄谔锷萼腭垩鹗苊阏呃',
    '诶诶诶',
    '恩蒽摁',
    '而儿鸸鲕尔耳迩饵洱珥铒二贰佴',
    '发罚乏伐阀筏垡法砝发珐',
    '翻番帆藩幡蕃凡烦繁泛樊蕃燔矾蘩钒蹯反返饭犯范贩泛梵畈',
    '方芳妨坊邡枋钫房防妨坊肪鲂访仿纺彷舫放',
    '非飞啡菲扉霏妃绯蜚鲱肥腓淝菲匪诽斐蜚翡悱篚榧费废沸肺吠痱狒镄芾',
    '分纷氛芬吩酚玢坟焚汾棼鼢粉分份奋愤粪忿偾瀵鲼',
    '风封丰峰疯锋蜂枫烽酆葑沣砜逢缝冯讽唪奉缝凤俸葑',
    '佛',
    '否缶',
    '夫肤敷孵呋稃麸趺跗夫服福佛幅伏符浮扶弗拂袱俘芙孚匐辐涪氟桴蜉苻茯莩菔幞怫艴郛绂绋凫祓砩黻罘稃蚨芾蝠府父腐抚辅甫俯斧脯釜腑拊滏黼服复父负副富付妇附赴腹覆赋傅缚咐阜讣驸赙馥蝮鲋鳆咐',
    '夹咖嘎胳伽旮嘎噶轧尜钆嘎尕尬',
    '该赅垓陔改概盖丐钙芥溉戤',
    '干甘肝杆尴乾竿坩苷柑泔矸疳酐感敢赶杆橄秆擀澉干赣淦绀旰',
    '刚钢纲缸扛杠冈肛罡港岗钢杠戆筻',
    '高糕膏皋羔睾篙槔稿搞藁槁缟镐杲告膏诰郜锆',
    '歌格哥戈割胳搁疙咯鸽屹仡圪纥袼革格隔葛阁胳搁蛤嗝骼颌搿膈镉塥鬲个各盖葛哿舸个各铬硌虼',
    '给',
    '根跟哏艮亘艮茛',
    '更耕庚羹赓耿颈梗哽鲠埂绠更',
    '工公共供功攻宫恭躬龚弓肱蚣觥巩拱汞珙共供贡',
    '句沟勾钩篝佝枸缑鞲狗苟岣枸笱够购构勾觏垢诟媾遘彀',
    '姑骨孤估辜咕呱箍沽菇轱鸪毂菰蛄酤觚骨古股鼓骨谷贾汩蛊毂鹄牯臌诂瞽罟钴嘏蛄鹘故顾固估雇锢梏牿崮痼鲴',
    '括瓜刮呱栝胍鸹寡呱剐挂褂卦诖',
    '乖掴拐怪',
    '关观官冠棺矜莞倌纶鳏管馆莞观惯冠贯罐灌掼盥涫鹳',
    '光咣胱桄广犷逛桄',
    '规归瑰龟硅闺皈傀圭妫鲑鬼轨诡癸匦庋宄晷簋贵桂跪柜刽炔刿桧炅鳜',
    '滚鲧衮绲磙辊棍',
    '过锅郭涡聒蝈崞埚呙国帼掴馘虢果裹猓椁蜾过',
    '哈铪虾蛤哈哈',
    '嘿咳嗨还孩骸海胲醢害亥骇氦',
    '酣憨顸鼾蚶含寒汗韩涵函晗焓邯邗喊罕阚汉汗憾翰撼旱捍悍瀚焊颔菡撖',
    '夯行航吭杭绗珩颃行巷沆',
    '蒿薅嚆号毫豪嚎壕貉嗥濠蚝好郝好号浩耗皓昊灏镐颢',
    '喝呵诃嗬和何合河核盒禾荷阂涸阖貉曷颌劾菏盍纥蚵翮和何喝赫吓贺荷鹤壑褐',
    '黑嘿嗨',
    '痕很狠恨',
    '哼亨行横衡恒蘅珩桁横',
    '哼',
    '轰哄烘薨訇红洪鸿宏虹弘泓闳蕻黉荭哄哄讧蕻',
    '侯喉猴瘊篌糇骺吼后候後厚侯逅堠鲎',
    '乎呼戏忽糊惚唿滹轷烀和胡湖糊核壶狐葫弧蝴囫瑚斛鹄醐猢槲鹕觳煳鹘虎浒唬琥护户互糊虎沪祜扈戽笏岵怙瓠鹱冱',
    '华化花哗砉华划滑哗豁猾骅铧话华化划画桦',
    '怀徊淮槐踝坏划',
    '欢獾还环寰鬟桓圜洹郇缳锾萑缓换患幻唤宦焕痪涣浣奂擐豢漶逭鲩',
    '荒慌肓黄皇煌惶徨璜簧凰潢蝗蟥遑隍磺癀湟篁鳇晃恍谎幌晃',
    '挥辉灰恢徽堕诙晖麾珲咴虺隳回徊蛔茴洄毁悔虺会汇惠慧溃绘讳贿晦秽诲彗烩荟卉喙恚浍哕缋桧蕙蟪',
    '婚昏荤阍混魂浑馄珲混诨溷',
    '豁劐攉锪耠和活火伙夥钬和或获货祸惑霍豁藿嚯镬蠖',
    '其几期机基击奇激积鸡迹绩饥缉圾姬矶肌讥叽稽畸跻羁嵇唧畿齑箕屐剞玑赍犄墼芨丌咭笄乩革及即辑级极集急籍吉疾嫉藉脊棘汲岌笈瘠诘亟楫蒺殛佶戢嵴蕺几给己革济纪挤脊戟虮掎麂记系计济寄际技纪继既齐季寂祭忌剂冀妓骥蓟悸伎暨霁稷偈鲫髻觊荠跽哜鲚洎芰',
    '家加佳夹嘉茄挟枷珈迦伽浃痂笳葭镓袈跏夹颊戛荚郏恝铗袷蛱假角脚甲搅贾缴绞饺矫佼狡剿侥皎胛铰挢岬徼湫敫钾嘏瘕价假架驾嫁稼家',
    '间坚监渐兼艰肩浅尖奸溅煎歼缄笺菅蒹搛湔缣戋犍鹣鲣鞯简减检剪捡拣俭碱茧柬蹇謇硷睑锏枧戬谫囝裥笕翦趼见间件建监渐健剑键荐鉴践舰箭贱溅槛谏僭涧饯毽锏楗腱牮踺',
    '将江疆姜浆僵缰茳礓豇讲奖蒋桨耩将强降酱浆虹匠犟绛洚糨',
    '教交焦骄郊胶椒娇浇姣跤蕉礁鲛僬鹪蛟艽茭嚼矫峤角脚搅缴绞饺矫佼狡剿侥皎挢徼湫敫铰教觉校叫较轿嚼窖酵噍峤徼醮',
    '接结节街阶皆揭楷嗟秸疖喈结节杰捷截洁劫竭睫桔拮孑诘桀碣偈颉讦婕羯鲒解姐界解价介借戒届藉诫芥疥蚧骱家价',
    '今金禁津斤筋巾襟矜衿尽仅紧谨锦瑾馑卺廑堇槿进近尽仅禁劲晋浸靳缙烬噤觐荩赆妗',
    '经京精惊睛晶荆兢鲸泾旌茎腈菁粳警景井颈憬阱儆刭肼经境竟静敬镜劲竞净径靖痉迳胫弪婧獍靓',
    '扃窘炯迥炅',
    '究纠揪鸠赳啾阄鬏九酒久韭灸玖就旧救疚舅咎臼鹫僦厩桕柩',
    '车据且居俱拘驹鞠锯趄掬疽裾苴椐锔狙琚雎鞫局菊桔橘锔举柜矩咀沮踽龃榉莒枸据句具剧巨聚拒距俱惧沮瞿锯炬趄飓踞遽倨钜犋屦榘窭讵醵苣',
    '捐圈娟鹃涓镌蠲卷锩圈卷俊倦眷隽绢狷桊鄄',
    '嗟撅噘觉绝决角脚嚼掘诀崛爵抉倔獗厥蹶攫谲矍孓橛噱珏桷劂爝镢蕨觖蹶倔',
    '军均君钧筠龟菌皲麇俊峻隽菌郡骏竣捃浚',
    '咖喀咔卡咯咔佧胩',
    '开揩锎慨凯铠楷恺蒈剀垲锴忾',
    '看刊堪勘龛戡侃砍坎槛阚莰看嵌瞰阚',
    '康慷糠闶扛抗炕亢伉闶钪',
    '尻考烤拷栲靠铐犒',
    '科颗柯呵棵苛磕坷嗑瞌轲稞疴蝌钶窠颏珂髁咳壳颏可渴坷轲岢可克客刻课恪嗑溘骒缂氪锞蚵',
    '肯恳啃垦龈裉',
    '坑吭铿',
    '空倥崆箜恐孔倥空控',
    '抠芤眍口扣寇叩蔻筘',
    '哭枯窟骷刳堀苦库裤酷喾绔',
    '夸垮侉跨挎胯',
    '蒯会快块筷脍哙侩狯浍郐',
    '宽髋款',
    '框筐匡哐诓狂诳夼况矿框旷眶邝圹纩贶',
    '亏窥盔岿悝魁睽逵葵奎馗夔喹隗暌揆蝰傀跬愧溃馈匮喟聩篑蒉愦',
    '昆坤鲲锟醌琨髡捆悃阃困',
    '括适阔扩廓栝蛞',
    '拉啦喇垃邋拉喇旯砬拉喇落拉辣腊蜡剌瘌啦',
    '来莱徕涞崃铼赖睐癞籁赉濑',
    '兰蓝栏拦篮澜婪岚斓阑褴镧谰懒览揽榄缆漤罱烂滥',
    '啷狼郎廊琅螂榔锒稂阆朗浪郎莨蒗阆',
    '捞劳牢唠崂铹痨醪老姥佬潦栳铑落络唠烙酪涝耢',
    '肋乐勒仂叻泐鳓了',
    '勒擂累雷擂羸镭嫘缧檑累蕾垒磊儡诔耒类泪累擂肋酹嘞',
    '棱楞棱塄冷愣',
    '哩离丽黎璃漓狸梨篱犁厘罹藜骊蜊黧缡喱鹂嫠蠡鲡蓠里理李礼哩鲤俚逦娌悝澧锂蠡醴鳢力利立历例丽励厉莉笠粒俐栗隶吏沥雳莅戾俪砺痢郦詈荔枥呖唳猁溧砾栎轹傈坜苈疠疬蛎鬲篥粝跞藓璃哩',
    '俩',
    '联连怜莲廉帘涟镰裢濂臁奁蠊鲢脸敛琏蔹裣练恋炼链殓楝潋',
    '量良梁凉粮粱踉莨椋墚两俩魉量亮辆凉谅晾踉靓',
    '撩撂聊疗辽僚寥撩撂缭寮燎嘹獠鹩了潦燎蓼钌了料廖镣撩撂尥钌',
    '咧裂咧列烈裂劣猎趔冽洌捩埒躐鬣咧',
    '林临秘邻琳淋霖麟鳞磷嶙辚粼遴啉瞵凛懔檩廪淋吝躏赁蔺膦',
    '拎令灵零龄凌玲铃陵伶聆囹棱菱苓翎棂瓴绫酃泠羚蛉柃鲮领令岭令另呤',
    '溜熘留流刘瘤榴浏硫琉遛馏镏旒骝鎏柳绺锍六陆溜碌遛馏镏鹨',
    '咯',
    '隆龙隆笼胧咙聋珑窿茏栊泷砻癃笼拢垄陇垅弄',
    '搂楼喽偻娄髅蝼蒌耧搂篓嵝露陋漏镂瘘喽',
    '噜撸卢炉庐芦颅泸轳鲈垆胪鸬舻栌鲁芦卤虏掳橹镥六路陆录露绿鹿碌禄辘麓赂漉戮簏鹭潞璐辂渌蓼逯轳氇',
    '峦挛孪栾銮滦鸾娈脔卵乱',
    '抡论轮伦沦仑抡囵纶论',
    '落罗捋罗逻萝螺锣箩骡猡椤脶镙裸倮蠃瘰落络洛骆咯摞烙珞泺漯荦硌雒罗',
    '略掠锊',
    '旅履屡侣缕吕捋铝偻褛膂稆律绿率虑滤氯驴榈闾',
    '呒',
    '妈麻摩抹蚂嬷吗麻蟆马吗码玛蚂犸骂蚂唛杩么吗嘛',
    '埋霾买荬卖麦迈脉劢',
    '颟埋蛮馒瞒蔓谩鳗鞔满螨慢漫曼蔓谩墁幔缦熳镘',
    '忙茫盲芒氓邙硭莽蟒漭',
    '猫毛猫矛茅髦锚牦旄蝥蟊茆卯铆峁泖昴冒贸帽貌茂耄瑁懋袤瞀',
    '么麽',
    '没眉梅媒枚煤霉玫糜酶莓嵋湄楣猸镅鹛美每镁浼妹魅昧谜媚寐袂',
    '闷门扪钔闷懑焖们',
    '蒙蒙盟朦氓萌檬瞢甍礞虻艨蒙猛勐懵蠓蜢锰艋梦孟',
    '眯咪迷弥谜靡糜醚麋猕祢縻蘼米眯靡弭敉脒芈密秘觅蜜谧泌汨宓幂嘧糸',
    '棉眠绵免缅勉腼冕娩渑湎沔眄黾面',
    '喵描苗瞄鹋秒渺藐缈淼杪邈眇妙庙缪',
    '乜咩灭蔑篾蠛',
    '民珉岷缗玟苠敏悯闽泯皿抿闵愍黾鳘',
    '名明鸣盟铭冥茗溟瞑暝螟酩命',
    '谬缪',
    '摸无模麽磨摸摩魔膜蘑馍摹谟嫫抹没万默莫末冒磨寞漠墨抹陌脉嘿沫蓦茉貉秣镆殁瘼耱貊貘',
    '哞谋牟眸缪鍪蛑侔某',
    '模毪母姆姥亩拇牡目木幕慕牧墓募暮牟穆睦沐坶苜仫钼',
    '嗯唔嗯唔嗯',
    '那南拿镎那哪那呢纳娜呐捺钠肭衲哪呐',
    '哪乃奶氖艿奈耐鼐佴萘柰',
    '囝囡难南男楠喃腩蝻赧难',
    '囊囔囊馕馕攮曩',
    '孬努挠呶猱铙硇蛲脑恼瑙垴闹淖',
    '哪呢呐讷呢呐',
    '哪馁那内',
    '嫩恁',
    '能',
    '嗯唔嗯唔嗯',
    '妮呢尼泥倪霓坭猊怩铌鲵你拟旎祢泥尿逆匿腻昵溺睨慝伲',
    '蔫拈年粘黏鲇鲶碾捻撵辇念廿酿埝',
    '娘酿酿',
    '鸟袅嬲茑尿溺脲',
    '捏涅聂孽蹑嗫啮镊镍乜陧颞臬蘖',
    '您恁',
    '宁凝拧咛狞柠苎甯聍拧宁拧泞佞',
    '妞牛纽扭钮狃忸拗',
    '农浓侬哝脓弄',
    '耨',
    '奴孥驽努弩胬怒',
    '暖',
    '娜挪傩诺懦糯喏搦锘',
    '虐疟',
    '女钕恧衄',
    '噢喔哦哦',
    '区欧殴鸥讴瓯沤偶呕藕耦呕沤怄',
    '派扒趴啪葩爬扒耙杷钯筢怕帕琶',
    '拍排牌徘俳排迫派湃蒎哌',
    '番攀潘扳般盘胖磐蹒爿蟠判盼叛畔拚襻袢泮',
    '乓膀滂旁庞膀磅彷螃逄耪胖',
    '炮抛泡脬跑炮袍刨咆狍匏庖跑炮泡疱',
    '呸胚醅陪培赔裴锫配佩沛辔帔旆霈',
    '喷盆湓喷',
    '烹抨砰澎怦嘭朋鹏彭棚蓬膨篷澎硼堋蟛捧碰',
    '批坏披辟劈坯霹噼丕纰砒邳铍皮疲啤脾琵毗郫鼙裨埤陴芘枇罴铍陂蚍蜱貔否匹劈痞癖圮擗吡庀仳疋屁辟僻譬媲淠甓睥',
    '片篇偏翩扁犏便蹁缏胼骈谝片骗',
    '漂飘剽缥螵朴瓢嫖漂瞟缥殍莩票漂骠嘌',
    '撇瞥氕撇丿苤',
    '拼拚姘贫频苹嫔颦品榀聘牝',
    '乒娉俜平评瓶凭萍屏冯苹坪枰鲆',
    '颇坡泊朴泼陂泺攴钋繁婆鄱皤叵钷笸破迫朴魄粕珀',
    '剖裒掊掊',
    '铺扑仆噗葡蒲仆脯菩匍璞濮莆镤普堡朴谱浦溥埔圃氆镨蹼暴铺堡曝瀑',
    '期七妻欺缉戚凄漆栖沏蹊嘁萋槭柒欹桤其奇棋齐旗骑歧琪祈脐祺祁崎琦淇岐荠俟耆芪颀圻骐畦亓萁蕲畦蛴蜞綦鳍麒起企启岂乞稽绮杞芑屺綮气妻器汽齐弃泣契迄砌憩汔亟讫葺碛',
    '掐伽葜袷卡恰洽髂',
    '千签牵迁谦铅骞悭芊愆阡仟岍扦佥搴褰钎前钱潜乾虔钳掮黔荨钤犍箝鬈浅遣谴缱肷欠歉纤嵌倩堑茜芡慊椠',
    '将枪抢腔呛锵跄羌戕戗镪蜣锖强墙蔷樯嫱强抢襁镪羟呛跄炝戗',
    '悄敲雀锹跷橇缲硗劁桥乔侨瞧翘蕉憔樵峤谯荞鞒悄巧雀愀翘俏窍壳峭撬鞘诮谯',
    '切茄伽且切窃怯趄妾砌惬锲挈郄箧慊',
    '亲钦侵衾琴秦勤芹擒矜覃禽噙廑溱檎锓嗪芩螓寝沁揿吣',
    '青清轻倾卿氢蜻圊鲭情晴擎氰檠黥请顷謦苘亲庆罄磬箐綮',
    '穷琼穹茕邛蛩筇跫銎',
    '秋邱丘龟蚯鳅楸湫求球仇囚酋裘虬俅遒赇泅逑犰蝤巯鼽糗',
    '区曲屈趋驱躯觑岖蛐祛蛆麴诎黢渠瞿衢癯劬璩氍朐磲鸲蕖蠼蘧取曲娶龋苣去趣觑阒戌',
    '圈悛全权泉拳诠颧蜷荃铨痊醛辁筌鬈犬绻畎劝券',
    '缺阙炔瘸却确雀榷鹊阕阙悫',
    '逡群裙麇',
    '然燃髯蚺染冉苒',
    '嚷瓤禳穰嚷攘壤禳让',
    '饶娆桡荛扰绕娆绕',
    '若惹喏热',
    '人任仁壬忍稔荏任认韧刃纫饪仞葚妊轫衽',
    '扔仍',
    '日',
    '容荣融蓉溶绒熔榕戎嵘茸狨肜蝾冗',
    '柔揉蹂糅鞣肉',
    '如儒茹嚅濡孺蠕薷铷襦颥辱乳汝入褥缛洳溽蓐',
    '软阮朊',
    '蕤蕊瑞锐芮睿枘蚋',
    '润闰',
    '若弱偌箬',
    '撒仨挲洒撒萨卅飒脎',
    '思塞腮鳃噻赛塞',
    '三叁毵散伞馓糁霰散',
    '丧桑嗓搡磉颡丧',
    '骚搔臊缲缫鳋扫嫂扫梢臊埽瘙',
    '色塞涩瑟啬铯穑',
    '森',
    '僧',
    '杀沙刹纱杉莎煞砂挲鲨痧裟铩傻沙啥厦煞霎嗄歃唼',
    '筛酾色晒',
    '山衫删煽扇珊杉栅跚姗潸膻芟埏钐舢苫髟闪陕掺掸单善扇禅擅膳讪汕赡缮嬗掸骟剡苫鄯钐疝蟮鳝',
    '商伤汤殇觞熵墒上赏晌垧上尚绱裳',
    '烧稍梢捎鞘蛸筲艄勺韶苕杓芍少少绍召稍哨邵捎潲劭',
    '奢赊猞畲折舌蛇佘舍社设舍涉射摄赦慑麝滠歙厍',
    '谁',
    '身深参申伸绅呻莘娠诜砷糁什神甚审沈婶谂哂渖矧甚慎渗肾蜃葚胂椹',
    '生声胜升牲甥笙绳渑省眚胜圣盛乘剩嵊晟',
    '师诗失施尸湿狮嘘虱蓍酾鲺时十实什识食石拾蚀埘莳炻鲥使始史驶屎矢豕是事世市士式视似示室势试释适氏饰逝誓嗜侍峙仕恃柿轼拭噬弑谥莳贳铈螫舐筮殖匙',
    '收熟手首守艏受授售瘦寿兽狩绶',
    '书输殊舒叔疏抒淑梳枢蔬倏菽摅姝纾毹殳疋熟孰赎塾秫数属署鼠薯暑蜀黍曙数术树述束竖恕墅漱戍庶澍沭丨腧',
    '刷唰耍刷',
    '衰摔甩率帅蟀',
    '栓拴闩涮',
    '双霜孀泷爽',
    '谁水说税睡',
    '吮顺舜瞬',
    '说数朔硕烁铄妁蒴槊搠',
    '思斯司私丝撕厮嘶鸶咝澌缌锶厶蛳死四似食寺肆伺饲嗣巳祀驷泗俟汜兕姒耜笥厕',
    '松忪淞崧嵩凇菘耸悚怂竦送宋诵颂讼',
    '搜艘馊嗖溲飕锼螋擞叟薮嗾瞍嗽擞',
    '苏稣酥俗诉速素肃宿缩塑溯粟簌夙嗉谡僳愫涑蔌觫',
    '酸狻算蒜',
    '虽尿荽睢眭濉随遂隋绥髓岁碎遂祟隧邃穗燧谇',
    '孙荪狲飧损笋榫隼',
    '缩莎梭嗦唆挲娑睃桫嗍蓑羧所索锁琐唢',
    '他她它踏塌遢溻铊趿塔鳎獭踏拓榻嗒蹋沓挞闼漯',
    '台胎苔台抬苔邰薹骀炱跆鲐呔太态泰汰酞肽钛',
    '摊贪滩瘫坍谈弹坛谭潭覃痰澹檀昙锬镡郯坦毯忐袒钽探叹炭碳',
    '汤趟铴镗耥羰堂唐糖膛塘棠搪溏螳瑭樘镗螗饧醣躺倘淌傥帑趟烫',
    '涛掏滔叨焘韬饕绦逃陶桃淘萄啕洮鼗讨套',
    '特忑忒慝铽',
    '忒',
    '腾疼藤誊滕',
    '体踢梯剔锑提题啼蹄醍绨缇鹈荑体替涕剃惕屉嚏悌倜逖绨裼',
    '天添田填甜恬佃阗畋钿腆舔忝殄掭',
    '挑佻祧条调迢鲦苕髫龆蜩笤挑窕跳眺粜',
    '贴帖萜铁帖帖餮',
    '听厅汀烃停庭亭婷廷霆蜓葶莛挺艇町铤梃梃',
    '通恫嗵同童彤铜桐瞳佟酮侗仝垌茼峒潼砼统筒桶捅侗同通痛恸',
    '偷头投骰钭透',
    '突秃凸图途徒屠涂荼菟酴土吐钍吐兔堍菟',
    '湍团抟疃彖',
    '推忒颓腿退褪蜕煺',
    '吞暾屯饨臀囤豚氽褪',
    '托脱拖乇陀舵驼砣驮沱跎坨鸵橐佗铊酡柁鼍妥椭庹魄拓唾柝箨',
    '挖哇凹娲蛙洼娃瓦佤瓦袜腽哇',
    '歪崴外',
    '湾弯蜿剜豌完玩顽丸纨芄烷晚碗挽婉惋宛莞娩畹皖绾琬脘菀万腕蔓',
    '汪尢王忘亡芒往网枉惘罔辋魍望王往忘旺妄',
    '委威微危巍萎偎薇逶煨崴葳隈为维围唯违韦惟帷帏圩囗潍桅嵬闱沩涠委伟唯尾玮伪炜纬萎娓苇猥痿韪洧隗诿艉鲔为位未味卫谓遗慰魏蔚畏胃喂尉渭猬軎',
    '温瘟文闻纹蚊雯璺阌稳吻紊刎问纹汶璺',
    '翁嗡蓊瓮蕹',
    '窝涡蜗喔倭挝莴哦我握卧哦渥沃斡幄肟硪龌',
    '於恶屋污乌巫呜诬兀钨邬圬无亡吴吾捂毋梧唔芜浯蜈鼯五武午舞伍侮捂妩忤鹉牾迕庑怃仵物务误恶悟乌雾勿坞戊兀晤鹜痦寤骛芴杌焐阢婺鋈',
    '西息希吸惜稀悉析夕牺腊昔熙兮溪嘻锡晰樨熄膝栖郗犀曦奚羲唏蹊淅皙汐嬉茜熹烯翕蟋歙浠僖穸蜥螅菥舾矽粞硒醯欷鼷席习袭媳檄隰觋喜洗禧徙玺屣葸蓰铣系细戏隙饩阋禊舄',
    '瞎虾呷峡侠狭霞暇辖遐匣黠瑕狎硖瘕柙下夏吓厦唬罅',
    '先鲜仙掀纤暹莶锨氙祆籼酰跹闲贤嫌咸弦娴衔涎舷鹇痫显险鲜洗跣猃藓铣燹蚬筅冼现见线限县献宪陷羡馅腺岘苋霰',
    '相香乡箱厢湘镶襄骧葙芗缃降详祥翔庠想响享飨饷鲞相向象像项巷橡蟓',
    '消销潇肖萧宵削嚣逍硝霄哮枭骁箫枵哓蛸绡魈淆崤小晓筱笑校效肖孝啸',
    '些歇楔蝎叶协鞋携斜胁谐邪挟偕撷勰颉缬写血写解谢泄契械屑卸懈泻亵蟹邂榭瀣薤燮躞廨绁渫榍獬',
    '心新欣辛薪馨鑫芯昕忻歆锌寻镡信芯衅囟',
    '兴星腥惺猩行形型刑邢陉荥饧硎省醒擤性兴姓幸杏悻荇',
    '兄胸凶匈汹芎雄熊',
    '修休羞咻馐庥鸺貅髹宿朽秀袖宿臭绣锈嗅岫溴',
    '需须虚吁嘘墟戌胥砉圩盱顼徐许浒栩诩糈醑续序绪蓄叙畜恤絮旭婿酗煦洫溆勖蓿',
    '宣喧轩萱暄谖揎儇煊旋悬玄漩璇痃选癣旋券炫渲绚眩铉泫碹楦镟',
    '削靴薛学穴噱踅泶雪鳕血谑',
    '熏勋荤醺薰埙曛窨獯寻询巡循旬驯荀峋洵恂郇浔鲟训迅讯逊熏殉巽徇汛蕈浚',
    '压雅呀押鸦哑鸭丫垭桠牙涯崖芽衙睚伢岈琊蚜雅瞧匹痖疋亚压讶轧娅迓揠氩砑呀',
    '烟燕咽殷焉淹阉腌嫣胭湮阏鄢菸崦恹言严研延沿颜炎阎盐岩铅蜒檐妍筵芫闫阽眼演掩衍奄俨偃魇鼹兖郾琰罨厣剡鼽研验沿厌燕宴咽雁焰艳谚彦焱晏唁砚堰赝餍滟酽谳',
    '央泱秧鸯殃鞅洋阳杨扬羊疡佯烊徉炀蛘养仰痒氧样漾恙烊怏鞅',
    '要约邀腰夭妖吆幺摇遥姚陶尧谣瑶窑肴侥铫珧轺爻徭繇鳐咬杳窈舀崾要药耀钥鹞曜疟',
    '耶噎椰掖爷耶邪揶铘也野冶业夜叶页液咽哗曳拽烨掖腋谒邺靥晔',
    '一医衣依椅伊漪咿揖噫猗壹铱欹黟移疑遗宜仪蛇姨夷怡颐彝咦贻迤痍胰沂饴圯荑诒眙嶷以已衣尾椅矣乙蚁倚迤蛾旖苡钇舣酏意义议易衣艺译异益亦亿忆谊抑翼役艾溢毅裔逸轶弈翌疫绎佚奕熠诣弋驿懿呓屹薏噫镒缢邑臆刈羿仡峄怿悒肄佾殪挹埸劓镱瘗癔翊蜴嗌翳',
    '因音烟阴姻殷茵荫喑湮氤堙洇铟银吟寅淫垠鄞霪狺夤圻龈引隐饮瘾殷尹蚓吲印饮荫胤茚窨',
    '应英鹰婴樱膺莺罂鹦缨瑛璎撄嘤营迎赢盈蝇莹荧萤萦瀛楹嬴茔滢潆荥蓥影颖颍瘿郢应硬映媵',
    '育哟唷哟',
    '拥庸佣雍臃邕镛墉慵痈壅鳙饔喁永勇涌踊泳咏俑恿甬蛹用佣',
    '优幽忧悠攸呦由游油邮尤犹柚鱿莸尢铀猷疣蚰蝣蝤繇莜有友黝酉莠牖铕卣有又右幼诱佑柚囿鼬宥侑蚴釉',
    '於吁迂淤纡瘀于与余予鱼愚舆娱俞愉馀逾渔渝俞萸瑜隅揄榆虞禺谀腴竽妤臾欤觎盂窬蝓嵛狳舁雩与语雨予宇羽禹圄屿龉伛圉庾瘐窳俣与语育遇狱雨欲预玉愈谷域誉吁蔚寓豫粥郁喻裕浴御驭尉谕毓妪峪芋昱煜熨燠菀蓣饫阈鬻聿钰鹆鹬蜮',
    '冤渊鸳眢鸢箢员元原园源圆缘援袁猿垣辕沅媛芫橼圜塬爰螈鼋远院愿怨苑媛掾垸瑗',
    '约曰说月乐越阅跃悦岳粤钥刖瀹栎樾龠钺',
    '晕氲员云匀筠芸耘纭昀郧允陨殒狁员运均韵晕孕蕴酝愠熨郓韫恽',
    '扎咂匝拶杂咱砸咋',
    '灾哉栽甾载仔宰崽在再载',
    '簪糌咱攒拶昝趱赞暂瓒錾咱',
    '赃臧锗驵藏脏葬奘',
    '遭糟凿早澡枣蚤藻缲造灶躁噪皂燥唣',
    '则责泽择咋啧迮帻赜笮箦舴侧仄昃',
    '贼',
    '怎谮',
    '曾增憎缯罾赠综缯甑锃',
    '查扎咋渣喳揸楂哳吒齄炸扎札喋轧闸铡眨砟炸咋诈乍蜡栅榨柞吒咤痄蚱',
    '摘侧斋择宅翟窄债祭寨砦瘵',
    '占沾粘瞻詹毡谵旃展斩辗盏崭搌战站占颤绽湛蘸栈',
    '张章彰璋蟑樟漳嫜鄣獐长掌涨仉丈涨帐障账胀仗杖瘴嶂幛',
    '着招朝嘲昭钊啁着找爪沼照赵召罩兆肇诏棹笊',
    '折遮蜇折哲辙辄谪蛰摺磔蜇者褶锗赭这浙蔗鹧柘着',
    '这',
    '真针珍斟贞侦甄臻箴砧桢溱蓁椹榛胗祯浈诊枕疹缜畛轸稹阵镇震圳振赈朕鸩',
    '正争征丁挣症睁徵蒸怔筝铮峥狰钲鲭整拯政正证挣郑症怔铮诤帧',
    '之只知指支织氏枝汁掷芝吱肢脂蜘栀卮胝祗直指职值执植殖侄踯摭絷跖埴只指纸止址旨徵趾咫芷枳祉轵黹酯知至制识治志致质智置秩滞帜稚挚掷峙窒炙痔栉桎帙轾贽痣豸陟忮彘膣雉鸷骘蛭踬郅觯',
    '中终钟忠衷锺盅忪螽舯种肿踵冢中种重众仲',
    '周州洲粥舟诌啁轴妯碡肘帚皱骤轴宙咒昼胄纣绉荮籀繇酎',
    '诸朱珠猪株蛛洙诛铢茱邾潴槠橥侏术逐筑竹烛躅竺舳瘃主属煮嘱瞩拄褚渚麈住注助著驻祝筑柱铸伫贮箸炷蛀杼翥苎疰',
    '抓挝爪',
    '拽转曳拽嘬',
    '专砖颛转传转赚撰沌篆啭馔',
    '装庄妆桩奘状壮撞幢僮戆',
    '追锥隹椎骓坠缀赘惴缒',
    '屯谆肫窀准',
    '桌捉卓拙涿焯倬着著琢缴灼酌浊濯茁啄斫镯诼禚擢浞',
    '资咨滋仔姿吱兹孜谘呲龇锱辎淄髭赀孳粢趑觜訾缁鲻嵫子紫仔梓姊籽滓秭笫耔茈訾自字渍恣眦',
    '宗踪综棕鬃枞腙总偬纵粽',
    '邹诹陬鄹驺鲰走奏揍',
    '租菹足族卒镞组祖阻诅俎',
    '钻躜纂缵赚钻攥',
    '堆嘴咀觜最罪醉蕞',
    '尊遵樽鳟撙',
    '作嘬作昨琢笮左佐撮作做坐座凿柞怍胙阼唑祚酢'
];
_pyvalue = [
    'a',
    'ai',
    'an',
    'ang',
    'ao',
    'ba',
    'bai',
    'ban',
    'bang',
    'bao',
    'bei',
    'ben',
    'beng',
    'bi',
    'bian',
    'biao',
    'bie',
    'bin',
    'bing',
    'bo',
    'bu',
    'ca',
    'cai',
    'can',
    'cang',
    'cao',
    'ce',
    'cen',
    'ceng',
    'cha',
    'chai',
    'chan',
    'chang',
    'chao',
    'che',
    'chen',
    'cheng',
    'chi',
    'chong',
    'chou',
    'chu',
    'chuai',
    'chuan',
    'chuang',
    'chui',
    'chun',
    'chuo',
    'ci',
    'cong',
    'cou',
    'cu',
    'cuan',
    'cui',
    'cun',
    'cuo',
    'da',
    'dai',
    'dan',
    'dang',
    'dao',
    'de',
    'dei',
    'deng',
    'di',
    'dia',
    'dian',
    'diao',
    'die',
    'ding',
    'diu',
    'dong',
    'dou',
    'du',
    'duan',
    'dui',
    'dun',
    'duo',
    'e',
    'ei',
    'en',
    'er',
    'fa',
    'fan',
    'fang',
    'fei',
    'fen',
    'feng',
    'fo',
    'fou',
    'fu',
    'ga',
    'gai',
    'gan',
    'gang',
    'gao',
    'ge',
    'gei',
    'gen',
    'geng',
    'gong',
    'gou',
    'gu',
    'gua',
    'guai',
    'guan',
    'guang',
    'gui',
    'gun',
    'guo',
    'ha',
    'hai',
    'han',
    'hang',
    'hao',
    'he',
    'hei',
    'hen',
    'heng',
    'hng',
    'hong',
    'hou',
    'hu',
    'hua',
    'huai',
    'huan',
    'huang',
    'hui',
    'hun',
    'huo',
    'ji',
    'jia',
    'jian',
    'jiang',
    'jiao',
    'jie',
    'jin',
    'jing',
    'jiong',
    'jiu',
    'ju',
    'juan',
    'jue',
    'jun',
    'ka',
    'kai',
    'kan',
    'kang',
    'kao',
    'ke',
    'ken',
    'keng',
    'kong',
    'kou',
    'ku',
    'kua',
    'kuai',
    'kuan',
    'kuang',
    'kui',
    'kun',
    'kuo',
    'la',
    'lai',
    'lan',
    'lang',
    'lao',
    'le',
    'lei',
    'leng',
    'li',
    'lia',
    'lian',
    'liang',
    'liao',
    'lie',
    'lin',
    'ling',
    'liu',
    'lo',
    'long',
    'lou',
    'lu',
    'luan',
    'lun',
    'luo',
    'lue',
    'lv',
    'm',
    'ma',
    'mai',
    'man',
    'mang',
    'mao',
    'me',
    'mei',
    'men',
    'meng',
    'mi',
    'mian',
    'miao',
    'mie',
    'min',
    'ming',
    'miu',
    'mo',
    'mou',
    'mu',
    'n',
    'na',
    'nai',
    'nan',
    'nang',
    'nao',
    'ne',
    'nei',
    'nen',
    'neng',
    'ng',
    'ni',
    'nian',
    'niang',
    'niao',
    'nie',
    'nin',
    'ning',
    'niu',
    'nong',
    'nou',
    'nu',
    'nuan',
    'nuo',
    'nue',
    'nv',
    'o',
    'ou',
    'pa',
    'pai',
    'pan',
    'pang',
    'pao',
    'pei',
    'pen',
    'peng',
    'pi',
    'pian',
    'piao',
    'pie',
    'pin',
    'ping',
    'po',
    'pou',
    'pu',
    'qi',
    'qia',
    'qian',
    'qiang',
    'qiao',
    'qie',
    'qin',
    'qing',
    'qiong',
    'qiu',
    'qu',
    'quan',
    'que',
    'qun',
    'ran',
    'rang',
    'rao',
    're',
    'ren',
    'reng',
    'ri',
    'rong',
    'rou',
    'ru',
    'ruan',
    'rui',
    'run',
    'ruo',
    'sa',
    'sai',
    'san',
    'sang',
    'sao',
    'se',
    'sen',
    'seng',
    'sha',
    'shai',
    'shan',
    'shang',
    'shao',
    'she',
    'shei',
    'shen',
    'sheng',
    'shi',
    'shou',
    'shu',
    'shua',
    'shuai',
    'shuan',
    'shuang',
    'shui',
    'shun',
    'shuo',
    'si',
    'song',
    'sou',
    'su',
    'suan',
    'sui',
    'sun',
    'suo',
    'ta',
    'tai',
    'tan',
    'tang',
    'tao',
    'te',
    'tei',
    'teng',
    'ti',
    'tian',
    'tiao',
    'tie',
    'ting',
    'tong',
    'tou',
    'tu',
    'tuan',
    'tui',
    'tun',
    'tuo',
    'wa',
    'wai',
    'wan',
    'wang',
    'wei',
    'wen',
    'weng',
    'wo',
    'wu',
    'xi',
    'xia',
    'xian',
    'xiang',
    'xiao',
    'xie',
    'xin',
    'xing',
    'xiong',
    'xiu',
    'xu',
    'xuan',
    'xue',
    'xun',
    'ya',
    'yan',
    'yang',
    'yao',
    'ye',
    'yi',
    'yin',
    'ying',
    'yo',
    'yong',
    'you',
    'yu',
    'yuan',
    'yue',
    'yun',
    'za',
    'zai',
    'zan',
    'zang',
    'zao',
    'ze',
    'zei',
    'zen',
    'zeng',
    'zha',
    'zhai',
    'zhan',
    'zhang',
    'zhao',
    'zhe',
    'zhei',
    'zhen',
    'zheng',
    'zhi',
    'zhong',
    'zhou',
    'zhu',
    'zhua',
    'zhuai',
    'zhuan',
    'zhuang',
    'zhui',
    'zhun',
    'zhuo',
    'zi',
    'zong',
    'zou',
    'zu',
    'zuan',
    'zui',
    'zun',
    'zuo'
];
function convertPY(chrStr) {
    if (chrStr == null || chrStr.length == 0)
        return '';
    var tmpchr = chrStr.charAt(0);
    if (chrStr.charCodeAt(0) <= 255)
        return tmpchr;
    for (var i = 0; i < _pystr.length; i++) {
        if (_pystr[i].indexOf(tmpchr) >= 0)
            return _pyvalue[i];
    }
    return '';
}
function convertPYs(str) {
    var arr = str.split('');
    var arrPY = [];
    var ssht;
    for (var i = 0; i < arr.length; i++) {
        ssht = convertPY(arr[i]);
        if (ssht) {
            arrPY.push(ssht);
        }
    }
    return arrPY.join('');
}
function createAndShowPluginUI(mainWin, versionString) {
    var winWidgets = buildWin(mainWin);
    winWidgets.version.text = versionString;
    var initW = mainWin.preferredSize.width || 360;
    var initH = mainWin.preferredSize.height || 600;
    mainWin.onResizing = mainWin.onResize = function () {
        this.layout.resize();
    };
    function applyInitialSize() {
        try {
            mainWin.size = [initW, initH];
        }
        catch (e) { }
    }
    if (mainWin instanceof Window) {
        mainWin.layout.layout(true);
        applyInitialSize();
        mainWin.layout.resize();
        mainWin.center();
        mainWin.show();
    }
    else {
        mainWin.layout.layout(true);
        applyInitialSize();
        mainWin.layout.resize();
    }
    return winWidgets;
}
function buildWin(mainWin) {
    mainWin.text = "摩多动画-4.6.7";
    mainWin.preferredSize.width = 360;
    mainWin.preferredSize.height = 680;
    mainWin.orientation = "column";
    mainWin.alignChildren = ["center", "top"];
    mainWin.spacing = 8;
    mainWin.margins = 8;
    var tabs = mainWin.add("tabbedpanel", undefined, undefined, { name: "tabs" });
    tabs.alignment = ["fill", "fill"];
    tabs.alignChildren = ["left", "top"];
    tabs.margins = 0;
    var tabExport = tabs.add("tab", undefined, undefined, { name: "tabExport" });
    tabExport.text = "🎬动画";
    tabExport.orientation = "column";
    tabExport.alignChildren = ["left", "top"];
    tabExport.spacing = 5;
    tabExport.margins = 0;
    var tabNewbie = tabs.add("tab", undefined, undefined, { name: "tabNewbie" });
    tabNewbie.text = "🐣新手";
    tabNewbie.orientation = "column";
    tabNewbie.alignChildren = ["left", "top"];
    tabNewbie.spacing = 5;
    tabNewbie.margins = 0;
    var tabTools = tabs.add("tab", undefined, undefined, { name: "tabTools" });
    tabTools.text = "🧐辅助";
    tabTools.orientation = "column";
    tabTools.alignChildren = ["left", "top"];
    tabTools.spacing = 2;
    tabTools.margins = [0, 5, 0, 0];
    var tabSettings = tabs.add("tab", undefined, undefined, { name: "tabSettings" });
    tabSettings.text = "🍔其他";
    tabSettings.orientation = "column";
    tabSettings.alignChildren = ["left", "top"];
    tabSettings.spacing = 5;
    tabSettings.margins = [0, 12, 0, 0];
    /* 插件发布/教程按钮移至页面底部的“脚本站点”面板 */
    var group1 = tabExport.add("group", undefined, { name: "group1" });
    group1.orientation = "row";
    group1.alignChildren = ["left", "center"];
    group1.spacing = 10;
    group1.margins = 0;
    var panel1 = tabExport.add("panel", undefined, undefined, { name: "panel1" });
    panel1.text = "工具";
    panel1.orientation = "column";
    panel1.alignChildren = ["left", "top"];
    panel1.spacing = 10;
    panel1.margins = 10;
    panel1.alignment = ["fill", "top"];
    var group2 = panel1.add("group", undefined, { name: "group2" });
    group2.orientation = "row";
    group2.alignChildren = ["left", "center"];
    group2.spacing = 6;
    group2.margins = 0;
    var scaleHalfToImageButton = group2.add("button", undefined, undefined, { name: "scaleHalfToImageButton" });
    scaleHalfToImageButton.helpTip = "将图层截图转成原来一半大小的图片图层";
    scaleHalfToImageButton.text = "转为半大小图片";
    scaleHalfToImageButton.preferredSize.width = 110;
    var scaleHalfToCompoundButton = group2.add("button", undefined, undefined, { name: "scaleHalfToCompoundButton" });
    scaleHalfToCompoundButton.helpTip = "将合成缩小一半，外面再套上一个合成，放大一倍";
    scaleHalfToCompoundButton.text = "转为半大小合成";
    scaleHalfToCompoundButton.preferredSize.width = 110;
    var btnHalfCompHelp = group2.add("button", undefined, "?", { name: "btnHalfCompHelp" });
    btnHalfCompHelp.preferredSize = [20, 20];
    var rowAutoCropExport = panel1.add("group", undefined, { name: "rowAutoCropExport" });
    rowAutoCropExport.orientation = "row";
    rowAutoCropExport.alignChildren = ["fill", "center"];
    rowAutoCropExport.spacing = 6;
    var btnAutoCrop = rowAutoCropExport.add("button", undefined, "Autocrop裁切", { name: "btnAutoCrop" });
    btnAutoCrop.preferredSize.width = 110;
    var btnCropDuration = rowAutoCropExport.add("button", undefined, "时间轴裁切", { name: "btnCropDuration" });
    btnCropDuration.preferredSize.width = 110;
    var btnCropDurationHelp = rowAutoCropExport.add("button", undefined, "?", { name: "btnCropDurationHelp" });
    btnCropDurationHelp.preferredSize = [20, 20];
    var rowAutoCropExport2 = panel1.add("group", undefined, { name: "rowAutoCropExport2" });
    rowAutoCropExport2.orientation = "row";
    rowAutoCropExport2.alignChildren = ["fill", "center"];
    var btnMaskCrop = rowAutoCropExport2.add("button", undefined, "遮罩裁剪", { name: "btnMaskCrop" });
    btnMaskCrop.preferredSize.width = 110;
    var btnAutoCropPreferences = rowAutoCropExport2.add("button", undefined, "裁剪设置", { name: "btnAutoCropPreferences" });
    btnAutoCropPreferences.preferredSize.width = 80;
    var btnAnchorCenter = rowAutoCropExport2.add("button", undefined, "居中", { name: "btnAnchorCenter" });
    btnAnchorCenter.preferredSize.width = 40;
    
    var panel2 = tabExport.add("panel", undefined, undefined, { name: "panel2" });
    panel2.text = "手动截图标记";
    panel2.orientation = "column";
    panel2.alignChildren = ["center", "top"];
    panel2.spacing = 10;
    panel2.margins = 10;
    panel2.alignment = ["fill", "top"];
    var group3 = panel2.add("group", undefined, { name: "group3" });
    group3.orientation = "row";
    group3.alignChildren = ["left", "center"];
    group3.spacing = 10;
    group3.margins = 0;
    group3.alignment = ["fill", "top"];
    var statictext1 = group3.add("statictext", undefined, undefined, { name: "statictext1" });
    statictext1.text = "截图数";
    var frameNum = group3.add('edittext {properties: {name: "frameNum"}}');
    frameNum.helpTip = "截取图片的数量，用“-”分隔截图图和省略图的帧数，例如2-4-3-5，表示序列帧共14帧，第1-2帧和7-9帧截图，其余的不截图，用前一帧显示";
    frameNum.text = "1";
    frameNum.preferredSize.width = 126;
    frameNum.alignment = ["left", "center"];
    var loopSprite = group3.add("checkbox", undefined, undefined, { name: "loopSprite" });
    loopSprite.helpTip = "标记该图层是否循环播放序列帧";
    loopSprite.text = "循环";
    loopSprite.value = true;
    loopSprite.alignment = ["left", "center"];
    var frameNumSpacer = group3.add("statictext", undefined, "");
    frameNumSpacer.alignment = ["fill", "center"];
    var btnFrameNumHelp = group3.add("button", undefined, "?", { name: "btnFrameNumHelp" });
    btnFrameNumHelp.preferredSize = [20, 20];
    var group4 = panel2.add("group", undefined, { name: "group4" });
    group4.orientation = "row";
    group4.alignChildren = ["left", "center"];
    group4.spacing = 10;
    group4.margins = 0;
    group4.alignment = ["fill", "top"];
    
    var addMarkerButton = group4.add("button", undefined, undefined, { name: "addMarkerButton" });
    addMarkerButton.text = "添加上述标记";
    addMarkerButton.preferredSize.width = 137;
    var removeMarkerButton = group4.add("button", undefined, undefined, { name: "removeMarkerButton" });
    removeMarkerButton.text = "清空所有标记";
    removeMarkerButton.preferredSize.width = 110;
    var group5 = panel2.add("group", undefined, { name: "group5" });
    group5.orientation = "row";
    group5.alignChildren = ["left", "center"];
    group5.spacing = 10;
    group5.margins = 0;
    group5.alignment = ["fill", "top"];
    var simpleAddMarkerButton = group5.add("button", undefined, undefined, { name: "simpleAddMarkerButton" });
    simpleAddMarkerButton.text = "*";
    simpleAddMarkerButton.preferredSize.width = 20;
    var addMarkerUseEmptyMarkersButton = group5.add("button", undefined, undefined, { name: "addMarkerUseEmptyMarkersButton" });
    addMarkerUseEmptyMarkersButton.helpTip = "动画需要先手动标记然后点击选择标记导出";
    addMarkerUseEmptyMarkersButton.text = "标记导出";
    addMarkerUseEmptyMarkersButton.preferredSize.width = 108;
    var addMarkerUseNoEmptyMarkersButton = group5.add("button", undefined, undefined, { name: "addMarkerUseNoEmptyMarkersButton" });
    addMarkerUseNoEmptyMarkersButton.helpTip = "动画需要先手动标记然后点击选择标记不导出";
    addMarkerUseNoEmptyMarkersButton.text = "标记不导出";
    addMarkerUseNoEmptyMarkersButton.preferredSize.width = 108;
    var quickShotPanel = tabSettings.add("group", undefined, { name: "quickShotPanel" });
    quickShotPanel.visible = false;
    quickShotPanel.orientation = "column";
    quickShotPanel.alignChildren = ["left", "center"];
    quickShotPanel.spacing = 0;
    quickShotPanel.margins = 0;
    quickShotPanel.alignment = ["left", "top"];
    quickShotPanel.minimumSize = [0, 0];
    quickShotPanel.maximumSize = [0, 0];
    quickShotPanel.preferredSize = [0, 0];
    var groupQuick = quickShotPanel.add("group", undefined, { name: "groupQuick" });
    groupQuick.orientation = "row";
    groupQuick.alignChildren = ["left", "center"];
    groupQuick.spacing = 6;
    groupQuick.margins = 0;
    var spriteMarkerButton = groupQuick.add("button", undefined, undefined, { name: "spriteMarkerButton" });
    spriteMarkerButton.text = "精灵图标记";
    spriteMarkerButton.preferredSize.width = 90;
    var btnSpriteMarkerHelp = groupQuick.add("button", undefined, "?", { name: "btnSpriteMarkerHelp" });
    btnSpriteMarkerHelp.preferredSize = [20, 20];
    var quickLoopSprite = groupQuick.add("checkbox", undefined, undefined, { name: "quickLoopSprite" });
    quickLoopSprite.helpTip = "标记该图层是否循环播放序列帧";
    quickLoopSprite.text = "循环";
    quickLoopSprite.value = true;
    var spriteFromCurrentCheck = groupQuick.add("checkbox", undefined, undefined, { name: "spriteFromCurrentCheck" });
    spriteFromCurrentCheck.text = "当前";
    spriteFromCurrentCheck.value = false;
    var spritePlusOneCheck = groupQuick.add("checkbox", undefined, undefined, { name: "spritePlusOneCheck" });
    spritePlusOneCheck.text = "+1帧";
    spritePlusOneCheck.value = false;
    spritePlusOneCheck.helpTip = "如果末尾导出有问题，请勾选";
    var groupNoBrain = quickShotPanel.add("group", undefined, { name: "groupNoBrain" });
    groupNoBrain.orientation = "row";
    groupNoBrain.alignChildren = ["left", "center"];
    groupNoBrain.spacing = 6;
    groupNoBrain.margins = 0;
    var noBrainMarkerButton = groupNoBrain.add("button", undefined, undefined, { name: "noBrainMarkerButton" });
    noBrainMarkerButton.text = "静帧标记";
    noBrainMarkerButton.preferredSize.width = 90;
    var btnNoBrainHelp = groupNoBrain.add("button", undefined, "?", { name: "btnNoBrainHelp" });
    btnNoBrainHelp.preferredSize = [20, 20];
    var noBrainFirstCheck = groupNoBrain.add("checkbox", undefined, undefined, { name: "noBrainFirstCheck" });
    noBrainFirstCheck.text = "首帧";
    noBrainFirstCheck.value = false;
    var noBrainCurrentCheck = groupNoBrain.add("checkbox", undefined, undefined, { name: "noBrainCurrentCheck" });
    noBrainCurrentCheck.text = "当前";
    noBrainCurrentCheck.value = false;
    var autoNoBrainMarkCheck = quickShotPanel.add("checkbox", undefined, undefined, { name: "autoNoBrainMarkCheck" });
    autoNoBrainMarkCheck.text = "自动给无标记预合成加静帧标记";
    autoNoBrainMarkCheck.value = false;
    var panelProjectTool = tabSettings.add("panel", undefined, undefined, { name: "panelProjectTool" });
    panelProjectTool.text = "项目整理";
    panelProjectTool.orientation = "column";
    panelProjectTool.alignChildren = ["fill", "top"];
    panelProjectTool.spacing = 6;
    panelProjectTool.margins = 10;
    panelProjectTool.alignment = ["fill", "top"];
    var rowProjectToolTop = panelProjectTool.add("group", undefined, { name: "rowProjectToolTop" });
    rowProjectToolTop.orientation = "row";
    rowProjectToolTop.alignChildren = ["left", "center"];
    rowProjectToolTop.alignment = ["fill", "top"];
    var btnProjectExportMove = rowProjectToolTop.add("button", undefined, "将选中图层挪到导出文件夹", { name: "btnProjectExportMove" });
    var projectToolSpacer = rowProjectToolTop.add("statictext", undefined, "");
    projectToolSpacer.alignment = ["fill", "center"];
    var panelProjectToolHelp = rowProjectToolTop.add("button", undefined, "?", { name: "panelProjectToolHelp" });
    panelProjectToolHelp.preferredSize = [20, 20];
    var rowDeleteTool = panelProjectTool.add("group", undefined, { name: "rowDeleteTool" });
    rowDeleteTool.orientation = "row";
    rowDeleteTool.alignChildren = ["left", "center"];
    var btnDeleteUnusedTool = rowDeleteTool.add("button", undefined, "删除所有未使用层", { name: "btnDeleteUnusedTool" });
    var chkTraverseTool = rowDeleteTool.add("checkbox", undefined, "遍历(慢)", { name: "chkTraverseTool" });
    var panelMemoryTool = tabSettings.add("panel", undefined, undefined, { name: "panelMemoryTool" });
    panelMemoryTool.text = "内存清理";
    panelMemoryTool.orientation = "column";
    panelMemoryTool.alignChildren = ["fill", "top"];
    panelMemoryTool.spacing = 6;
    panelMemoryTool.margins = 10;
    panelMemoryTool.alignment = ["fill", "top"];
    var rowMemoryToolTop = panelMemoryTool.add("group", undefined, { name: "rowMemoryToolTop" });
    rowMemoryToolTop.orientation = "row";
    rowMemoryToolTop.alignChildren = ["left", "center"];
    rowMemoryToolTop.alignment = ["fill", "top"];
    var btnPurge = rowMemoryToolTop.add("button", undefined, "内存清理", { name: "btnPurge" });
    var autoGroupTool = rowMemoryToolTop.add("group", undefined, { name: "autoGroupTool" });
    autoGroupTool.orientation = "row";
    autoGroupTool.alignChildren = ["fill", "top"];
    var autoCheckTool = autoGroupTool.add("checkbox", undefined, "自动清理", { name: "autoCheckTool" });
    var autoInputTool = autoGroupTool.add("edittext", undefined, "5", { name: "autoInputTool" });
    autoInputTool.characters = 4;
    var autoLabelTool = autoGroupTool.add("statictext", undefined, "分钟", { name: "autoLabelTool" });
    var memoryToolSpacer = rowMemoryToolTop.add("statictext", undefined, "");
    memoryToolSpacer.alignment = ["fill", "center"];
    var panelMemoryToolHelp = rowMemoryToolTop.add("button", undefined, "?", { name: "panelMemoryToolHelp" });
    panelMemoryToolHelp.preferredSize = [20, 20];
    var panel3 = tabSettings.add("panel", undefined, undefined, { name: "panel3" });
    panel3.text = "非网页循环动画标记";
    panel3.orientation = "row";
    panel3.alignChildren = ["left", "top"];
    panel3.spacing = 6;
    panel3.margins = 10;
    panel3.alignment = ["fill", "top"];
    var addJsonStartLoopButton = panel3.add("button", undefined, undefined, { name: "addJsonStartLoopButton" });
    addJsonStartLoopButton.text = "添加开始时间";
    addJsonStartLoopButton.preferredSize.width = 110;
    var addJsonEndLoopButton = panel3.add("button", undefined, undefined, { name: "addJsonEndLoopButton" });
    addJsonEndLoopButton.text = "添加结束时间";
    addJsonEndLoopButton.preferredSize.width = 110;
    var panel3Spacer = panel3.add("statictext", undefined, "");
    panel3Spacer.alignment = ["fill", "center"];
    var panel3Help = panel3.add("button", undefined, "?", { name: "panel3Help" });
    panel3Help.preferredSize = [20, 20];
    var panel4 = tabSettings.add("panel", undefined, undefined, { name: "panel4" });
    panel4.text = "事件标记";
    panel4.orientation = "row";
    panel4.alignChildren = ["left", "center"];
    panel4.spacing = 6;
    panel4.margins = 10;
    panel4.alignment = ["fill", "top"];
    var eventName = panel4.add('edittext {properties: {name: "eventName"}}');
    eventName.helpTip = "事件名字";
    eventName.preferredSize.width = 69;
    eventName.alignment = ["left", "fill"];
    var eventHint = panel4.add("statictext", undefined, "", { name: "eventHint" });
    eventHint.text = "图层名建议写上所属图层，便于开发定位触发源";
    eventHint.alignment = ["left", "center"];
    var group6 = panel4.add("group", undefined, { name: "group6" });
    group6.orientation = "row";
    group6.alignChildren = ["left", "center"];
    group6.spacing = 10;
    group6.margins = 0;
    var addEventMarkerButton = group6.add("button", undefined, undefined, { name: "addEventMarkerButton" });
    addEventMarkerButton.text = "添加事件";
    addEventMarkerButton.justify = "right";
    var removeEventMarkerButton = group6.add("button", undefined, undefined, { name: "removeEventMarkerButton" });
    removeEventMarkerButton.text = "清空事件";
    removeEventMarkerButton.justify = "right";
    var panel4Spacer = panel4.add("statictext", undefined, "");
    panel4Spacer.alignment = ["fill", "center"];
    var panel4Help = panel4.add("button", undefined, "?", { name: "panel4Help" });
    panel4Help.preferredSize = [20, 20];
    var extraPanel = tabSettings.add("panel", undefined, undefined, { name: "extraPanel" });
    extraPanel.text = "额外功能";
    extraPanel.orientation = "column";
    extraPanel.alignChildren = ["left", "top"];
    extraPanel.spacing = 6;
    extraPanel.margins = 10;
    extraPanel.alignment = ["fill", "top"];
    var extraRowTop = extraPanel.add("group", undefined, { name: "extraRowTop" });
    extraRowTop.orientation = "row";
    extraRowTop.alignChildren = ["left", "center"];
    extraRowTop.alignment = ["fill", "top"];
    var exportMp4 = extraRowTop.add("checkbox", undefined, undefined, { name: "exportMp4" });
    exportMp4.text = "同时导出视频(需配置名字含mp4的导出模板)";
    exportMp4.alignment = ["left", "top"];
    var extraPanelSpacer = extraRowTop.add("statictext", undefined, "");
    extraPanelSpacer.alignment = ["fill", "center"];
    var extraPanelHelp = extraRowTop.add("button", undefined, "?", { name: "extraPanelHelp" });
    extraPanelHelp.preferredSize = [20, 20];
    var autoCollectExportComp = extraPanel.add("checkbox", undefined, undefined, { name: "autoCollectExportComp" });
    autoCollectExportComp.text = "自动收纳整理导出合成";
    autoCollectExportComp.alignment = ["left", "top"];
    var sitePanel = tabSettings.add("panel", undefined, undefined, { name: "sitePanel" });
    sitePanel.text = "脚本站点";
    sitePanel.orientation = "column";
    sitePanel.alignChildren = ["left", "top"];
    sitePanel.spacing = 6;
    sitePanel.margins = 10;
    sitePanel.alignment = ["fill", "top"];
    var siteRowTop = sitePanel.add("group", undefined, { name: "siteRowTop" });
    siteRowTop.orientation = "row";
    siteRowTop.alignChildren = ["left", "center"];
    siteRowTop.alignment = ["fill", "top"];
    var btnPluginRelease = siteRowTop.add("button", undefined, "插件发布页", { name: "btnPluginRelease" });
    btnPluginRelease.preferredSize.width = 240;
    btnPluginRelease.alignment = ["left", "top"];
    var sitePanelSpacer = siteRowTop.add("statictext", undefined, "");
    sitePanelSpacer.alignment = ["left", "center"];
    var sitePanelHelp = siteRowTop.add("button", undefined, "?", { name: "sitePanelHelp" });
    sitePanelHelp.preferredSize = [20, 20];
    var btnPluginTutorial = sitePanel.add("button", undefined, "插件教程", { name: "btnPluginTutorial" });
    btnPluginTutorial.alignment = ["left", "top"];
    btnPluginTutorial.preferredSize.width = 240;
    var group7 = tabExport.add("group", undefined, { name: "group7" });
    group7.orientation = "row";
    group7.alignChildren = ["center", "center"];
    group7.spacing = 6;
    group7.margins = [0, 10, 0, 10];
    group7.alignment = ["fill", "top"];
    var webRadio = group7.add("radiobutton", undefined, undefined, { name: "webRadio" });
    webRadio.text = "网页动画";
    webRadio.value = true;
    var cocosRadio = group7.add("radiobutton", undefined, undefined, { name: "cocosRadio" });
    cocosRadio.text = "Cocos";
    var canvasRadio = group7.add("radiobutton", undefined, undefined, { name: "canvasRadio" });
    canvasRadio.text = "Canvas";
    var btnCanvasHelp = group7.add("button", undefined, "?", { name: "btnCanvasHelp" });
    btnCanvasHelp.preferredSize = [20, 20];
    var webSettingPanel = tabExport.add("panel", undefined, undefined, { name: "webSettingPanel" });
    webSettingPanel.text = "网页导出设置";
    webSettingPanel.orientation = "column";
    webSettingPanel.alignChildren = ["center", "top"];
    webSettingPanel.spacing = 3;
    webSettingPanel.margins = 10;
    webSettingPanel.alignment = ["fill", "top"];
    var group8 = webSettingPanel.add("group", undefined, { name: "group8" });
    group8.orientation = "row";
    group8.alignChildren = ["left", "center"];
    group8.spacing = 6;
    group8.margins = 1;
    group8.alignment = ["left", "top"];
    var cssAnim = group8.add("radiobutton", undefined, undefined, { name: "cssAnim" });
    cssAnim.helpTip = "CSS参数动画";
    cssAnim.text = "普通";
    cssAnim.value = true;
    cssAnim.onClick = function () {
        if (cssAnim.value) {
            pxRadio.value = false;
            remRadio.value = false;
            rpxRadio.value = false;
            allRadio.value = true;
        }
    };
    var easeAnim = group8.add("radiobutton", undefined, undefined, { name: "easeAnim" });
    easeAnim.helpTip = "支持更多动画运动曲线";
    easeAnim.text = "JS动画";
    var frameAnim = group8.add("radiobutton", undefined, undefined, { name: "frameAnim" });
    frameAnim.helpTip = "CSS动画，但是逐帧记录动画参数";
    frameAnim.text = "逐帧";
    var webSettingHelp = group8.add("button", undefined, "?", { name: "webSettingHelp" });
    webSettingHelp.preferredSize = [20, 20];
    var group9 = webSettingPanel.add("group", undefined, { name: "group9" });
    group9.orientation = "row";
    group9.alignChildren = ["left", "center"];
    group9.spacing = 20;
    group9.margins = 1;
    group9.alignment = ["left", "top"];
    var pxRadio = group9.add("radiobutton", undefined, undefined, { name: "pxRadio" });
    pxRadio.helpTip = "px";
    pxRadio.text = "PC";
    pxRadio.value = false;
    var remRadio = group9.add("radiobutton", undefined, undefined, { name: "remRadio" });
    remRadio.helpTip = "rem";
    remRadio.text = "移动";
    var rpxRadio = group9.add("radiobutton", undefined, undefined, { name: "rpxRadio" });
    rpxRadio.helpTip = "px + rpx";
    rpxRadio.text = "小程序";
    var allRadio = group9.add("radiobutton", undefined, undefined, { name: "allRadio" });
    allRadio.helpTip = "px + rem + rpx";
    allRadio.text = "All";
    allRadio.value = true;
    var atlasPanel = tabSettings.add("panel", undefined, undefined, { name: "atlasPanel" });
    atlasPanel.text = "精灵图长宽设置";
    atlasPanel.orientation = "column";
    atlasPanel.alignChildren = ["left", "top"];
    atlasPanel.spacing = 10;
    atlasPanel.margins = 10;
    atlasPanel.alignment = ["fill", "top"];
    var atlasGroup = atlasPanel.add("group", undefined, { name: "atlasGroup" });
    atlasGroup.orientation = "row";
    atlasGroup.alignChildren = ["left", "center"];
    atlasGroup.spacing = 12;
    atlasGroup.margins = 1;
    atlasGroup.alignment = ["left", "top"];
    var rectangleRadio = atlasGroup.add("radiobutton", undefined, undefined, { name: "rectangleRadio" });
    rectangleRadio.text = "方图集";
    rectangleRadio.value = true;
    var pixelSquareRadio = atlasGroup.add("radiobutton", undefined, undefined, { name: "pixelSquareRadio" });
    pixelSquareRadio.text = "像素方图集";
    var rowRadio = atlasGroup.add("radiobutton", undefined, undefined, { name: "rowRadio" });
    rowRadio.text = "行图集";
    var columnRadio = atlasGroup.add("radiobutton", undefined, undefined, { name: "columnRadio" });
    columnRadio.text = "列图集";
    var atlasSpacer = atlasGroup.add("statictext", undefined, "");
    atlasSpacer.alignment = ["fill", "center"];
    var atlasPanelHelp = atlasGroup.add("button", undefined, "?", { name: "atlasPanelHelp" });
    atlasPanelHelp.preferredSize = [20, 20];
    var group11 = webSettingPanel.add("group", undefined, { name: "group11" });
    group11.orientation = "row";
    group11.alignChildren = ["left", "center"];
    group11.spacing = 9;
    group11.margins = 1;
    group11.alignment = ["left", "top"];
    var enterCheck = group11.add("checkbox", undefined, undefined, { name: "enterCheck" });
    enterCheck.text = "进场动画";
    enterCheck.value = true;
    var loopCheck = group11.add("checkbox", undefined, undefined, { name: "loopCheck" });
    loopCheck.text = "循环动画";
    loopCheck.value = true;
    var standardPixelCheck = group11.add("checkbox", undefined, undefined, { name: "standardPixelCheck" });
    standardPixelCheck.text = "0.75倍";
    standardPixelCheck.value = false;
    var halfPixelCheck = group11.add("checkbox", undefined, undefined, { name: "halfPixelCheck" });
    halfPixelCheck.text = "0.5倍";
    halfPixelCheck.value = false;
    // 遮罩独立动画（实验）：两个互斥模式。默认都不勾选 → 走原有导出逻辑（产物与旧版逐字节一致）。
    // 必须单独开一行（group12）：group11 是 row 布局，直接加进去会和"0.5倍"挤在同一行，被挤出可视区域。
    var group12 = webSettingPanel.add("group", undefined, { name: "group12" });
    group12.orientation = "row";
    group12.alignChildren = ["left", "center"];
    group12.spacing = 9;
    group12.margins = 1;
    group12.alignment = ["left", "top"];
    var matteIndepCheck = group12.add("checkbox", undefined, undefined, { name: "matteIndepCheck" });
    matteIndepCheck.text = "遮罩独立动画(实验)";
    matteIndepCheck.value = false;
    var matteSvgCheck = group12.add("checkbox", undefined, undefined, { name: "matteSvgCheck" });
    matteSvgCheck.text = "遮罩独立动画SVG(实验)";
    matteSvgCheck.value = false;
    var panel5 = tabExport.add("panel", undefined, undefined, { name: "panel5" });
    panel5.text = "数据导出";
    panel5.orientation = "column";
    panel5.alignChildren = ["center", "top"];
    panel5.spacing = 10;
    panel5.margins = 10;
    panel5.alignment = ["fill", "top"];
    var exportRow = panel5.add("group", undefined, { name: "exportRow" });
    exportRow.orientation = "row";
    exportRow.alignChildren = ["left", "center"];
    exportRow.spacing = 6;
    var exportButton = exportRow.add("button", undefined, undefined, { name: "exportButton" });
    exportButton.helpTip = "导出一个单独的项目";
    exportButton.text = "导出";
    exportButton.preferredSize.width = 260;
    exportButton.minimumSize.width = 260;
    exportButton.maximumSize.width = 260;
    exportButton.alignment = ["left", "top"];
    var btnExportHelp = exportRow.add("button", undefined, "?", { name: "btnExportHelp" });
    btnExportHelp.preferredSize = [20, 20];
    var group12 = panel5.add("group", undefined, { name: "group12" });
    group12.orientation = "row";
    group12.alignChildren = ["left", "top"];
    group12.spacing = 10;
    group12.margins = 0;
    group12.alignment = ["left", "top"];
    var exportToMultiInProjectButton = group12.add("button", undefined, undefined, { name: "exportToMultiInProjectButton" });
    exportToMultiInProjectButton.helpTip = "批量导出后每个项目都是单独一个文件夹";
    exportToMultiInProjectButton.text = "项目中批量导出";
    exportToMultiInProjectButton.preferredSize.width = 140;
    exportToMultiInProjectButton.alignment = ["left", "top"];
    var exportToMultiInCompoundButton = group12.add("button", undefined, undefined, { name: "exportToMultiInCompoundButton" });
    exportToMultiInCompoundButton.helpTip = "批量导出后所有项目都会合在一个文件夹中";
    exportToMultiInCompoundButton.text = "合成中批量导出";
    exportToMultiInCompoundButton.preferredSize.width = 140;
    exportToMultiInCompoundButton.alignment = ["left", "top"];
    exportToMultiInCompoundButton.preferredSize.width = 124;
    exportToMultiInCompoundButton.alignment = ["left", "top"];
    var version = tabExport.add("statictext", undefined, undefined, { name: "version" });
    version.text = "";
    version.alignment = ["center", "top"];
    var group1Newbie = tabNewbie.add("group", undefined, { name: "group1Newbie" });
    group1Newbie.orientation = "row";
    group1Newbie.alignChildren = ["left", "center"];
    group1Newbie.spacing = 10;
    group1Newbie.margins = 0;
    group1Newbie.visible = false;
    group1Newbie.preferredSize.height = 0;
    var panel1Newbie = tabNewbie.add("panel", undefined, undefined, { name: "panel1Newbie" });
    panel1Newbie.text = "工具";
    panel1Newbie.orientation = "column";
    panel1Newbie.alignChildren = ["left", "top"];
    panel1Newbie.spacing = 0;
    panel1Newbie.margins = 10;
    panel1Newbie.alignment = ["fill", "top"];
    var group2Newbie = panel1Newbie.add("group", undefined, { name: "group2Newbie" });
    group2Newbie.orientation = "row";
    group2Newbie.alignChildren = ["left", "center"];
    group2Newbie.spacing = 6;
    group2Newbie.margins = 0;
    var scaleHalfToImageButtonNewbie = group2Newbie.add("button", undefined, undefined, { name: "scaleHalfToImageButtonNewbie" });
    scaleHalfToImageButtonNewbie.helpTip = "将图层截图转成原来一半大小的图片图层";
    scaleHalfToImageButtonNewbie.text = "转为半大小图片";
    scaleHalfToImageButtonNewbie.preferredSize.width = 110;
    var scaleHalfToCompoundButtonNewbie = group2Newbie.add("button", undefined, undefined, { name: "scaleHalfToCompoundButtonNewbie" });
    scaleHalfToCompoundButtonNewbie.helpTip = "将合成缩小一半，外面再套上一个合成，放大一倍";
    scaleHalfToCompoundButtonNewbie.text = "转为半大小合成";
    scaleHalfToCompoundButtonNewbie.preferredSize.width = 110;
    var btnHalfCompHelpNewbie = group2Newbie.add("button", undefined, "?", { name: "btnHalfCompHelpNewbie" });
    btnHalfCompHelpNewbie.preferredSize = [20, 20];
    var rowAutoCropExportNewbie = panel1Newbie.add("group", undefined, { name: "rowAutoCropExportNewbie" });
    rowAutoCropExportNewbie.orientation = "row";
    rowAutoCropExportNewbie.alignChildren = ["fill", "center"];
    rowAutoCropExportNewbie.spacing = 6;
    rowAutoCropExportNewbie.visible = false;
    rowAutoCropExportNewbie.margins = 0;
    rowAutoCropExportNewbie.preferredSize.height = 0;
    rowAutoCropExportNewbie.minimumSize.height = 0;
    rowAutoCropExportNewbie.maximumSize.height = 0;
    var btnAutoCropNewbie = rowAutoCropExportNewbie.add("button", undefined, "Autocrop裁切", { name: "btnAutoCropNewbie" });
    btnAutoCropNewbie.preferredSize.width = 110;
    var btnCropDurationNewbie = rowAutoCropExportNewbie.add("button", undefined, "时间轴裁切", { name: "btnCropDurationNewbie" });
    btnCropDurationNewbie.preferredSize.width = 110;
    var btnCropDurationHelpNewbie = rowAutoCropExportNewbie.add("button", undefined, "?", { name: "btnCropDurationHelpNewbie" });
    btnCropDurationHelpNewbie.preferredSize = [20, 20];
    var rowAutoCropExport2Newbie = panel1Newbie.add("group", undefined, { name: "rowAutoCropExport2Newbie" });
    rowAutoCropExport2Newbie.orientation = "row";
    rowAutoCropExport2Newbie.alignChildren = ["fill", "center"];
    rowAutoCropExport2Newbie.visible = false;
    rowAutoCropExport2Newbie.margins = 0;
    rowAutoCropExport2Newbie.preferredSize.height = 0;
    rowAutoCropExport2Newbie.minimumSize.height = 0;
    rowAutoCropExport2Newbie.maximumSize.height = 0;
    var btnMaskCropNewbie = rowAutoCropExport2Newbie.add("button", undefined, "遮罩裁剪", { name: "btnMaskCropNewbie" });
    btnMaskCropNewbie.preferredSize.width = 110;
    var btnAutoCropPreferencesNewbie = rowAutoCropExport2Newbie.add("button", undefined, "裁剪设置", { name: "btnAutoCropPreferencesNewbie" });
    btnAutoCropPreferencesNewbie.preferredSize.width = 70;
    var btnAnchorCenterNewbie = rowAutoCropExport2Newbie.add("button", undefined, "锚点居中", { name: "btnAnchorCenterNewbie" });
    btnAnchorCenterNewbie.preferredSize.width = 70;
    
    var panelMarkNewbie = tabNewbie.add("panel", undefined, undefined, { name: "panelMarkNewbie" });
    panelMarkNewbie.text = "合成标记";
    panelMarkNewbie.orientation = "column";
    panelMarkNewbie.alignChildren = ["left", "top"];
    panelMarkNewbie.spacing = 10;
    panelMarkNewbie.margins = 10;
    panelMarkNewbie.alignment = ["fill", "top"];
    var cropRowNewbie = panelMarkNewbie.add("group", undefined, { name: "cropRowNewbie" });
    cropRowNewbie.orientation = "row";
    cropRowNewbie.alignChildren = ["left", "center"];
    cropRowNewbie.spacing = 6;
    var btnTimelineCropNewbie = cropRowNewbie.add("button", undefined, "合成裁剪", { name: "btnTimelineCropNewbie" });
    btnTimelineCropNewbie.preferredSize.width = 80;
    var btnStillCropMarkNewbie = cropRowNewbie.add("button", undefined, "静态合成裁剪并标记", { name: "btnStillCropMarkNewbie" });
    btnStillCropMarkNewbie.preferredSize.width = 130;
    var btnTimelineCropHelpNewbie = cropRowNewbie.add("button", undefined, "?", { name: "btnTimelineCropHelpNewbie" });
    var spriteCropRowNewbie = panelMarkNewbie.add("group", undefined, { name: "spriteCropRowNewbie" });
    spriteCropRowNewbie.orientation = "row";
    spriteCropRowNewbie.alignChildren = ["left", "center"];
    spriteCropRowNewbie.spacing = 6;
    var btnSpriteCropMarkNewbie = spriteCropRowNewbie.add("button", undefined, "序列帧动画一键裁切并标记", { name: "btnSpriteCropMarkNewbie" });
    btnSpriteCropMarkNewbie.preferredSize.width = 220;
    btnSpriteCropMarkNewbie.preferredSize.height = 50;
    var btnSpriteCropMarkHelpNewbie = spriteCropRowNewbie.add("button", undefined, "?", { name: "btnSpriteCropMarkHelpNewbie" });
    var spriteMarkOptionsNewbie = panelMarkNewbie.add("group", undefined, { name: "spriteMarkOptionsNewbie" });
    spriteMarkOptionsNewbie.orientation = "row";
    spriteMarkOptionsNewbie.alignChildren = ["left", "center"];
    spriteMarkOptionsNewbie.spacing = 10;
    var spriteMarkLoopNewbie = spriteMarkOptionsNewbie.add("checkbox", undefined, "循环", { name: "spriteMarkLoopNewbie" });
    spriteMarkLoopNewbie.value = true;
    var spriteMarkCurrentNewbie = spriteMarkOptionsNewbie.add("checkbox", undefined, "当前", { name: "spriteMarkCurrentNewbie" });
    spriteMarkCurrentNewbie.value = false;
    var spriteMarkPlusOneNewbie = spriteMarkOptionsNewbie.add("checkbox", undefined, "+1帧", { name: "spriteMarkPlusOneNewbie" });
    spriteMarkPlusOneNewbie.value = false;
    var btnMarkAnchorCenterNewbie = spriteMarkOptionsNewbie.add("button", undefined, "锚点居中", { name: "btnMarkAnchorCenterNewbie" });
    btnMarkAnchorCenterNewbie.preferredSize.width = 70;
    var quickShotPanelNewbie = tabTools.add("panel", undefined, undefined, { name: "quickShotPanelNewbie" });
    quickShotPanelNewbie.text = "快速精灵图截图标记";
    quickShotPanelNewbie.orientation = "column";
    quickShotPanelNewbie.alignChildren = ["left", "center"];
    quickShotPanelNewbie.spacing = 10;
    quickShotPanelNewbie.margins = 10;
    quickShotPanelNewbie.alignment = ["fill", "top"];
    var groupQuickNewbie = quickShotPanelNewbie.add("group", undefined, { name: "groupQuickNewbie" });
    groupQuickNewbie.orientation = "row";
    groupQuickNewbie.alignChildren = ["left", "center"];
    groupQuickNewbie.spacing = 6;
    groupQuickNewbie.margins = 0;
    var spriteMarkerButtonNewbie = groupQuickNewbie.add("button", undefined, undefined, { name: "spriteMarkerButtonNewbie" });
    spriteMarkerButtonNewbie.text = "精灵图标记";
    spriteMarkerButtonNewbie.preferredSize.width = 90;
    var btnSpriteMarkerHelpNewbie = groupQuickNewbie.add("button", undefined, "?", { name: "btnSpriteMarkerHelpNewbie" });
    btnSpriteMarkerHelpNewbie.preferredSize = [20, 20];
    var quickLoopSpriteNewbie = groupQuickNewbie.add("checkbox", undefined, undefined, { name: "quickLoopSpriteNewbie" });
    quickLoopSpriteNewbie.helpTip = "标记该图层是否循环播放序列帧";
    quickLoopSpriteNewbie.text = "循环";
    quickLoopSpriteNewbie.value = true;
    var spriteFromCurrentCheckNewbie = groupQuickNewbie.add("checkbox", undefined, undefined, { name: "spriteFromCurrentCheckNewbie" });
    spriteFromCurrentCheckNewbie.text = "当前";
    spriteFromCurrentCheckNewbie.value = false;
    var spritePlusOneCheckNewbie = groupQuickNewbie.add("checkbox", undefined, undefined, { name: "spritePlusOneCheckNewbie" });
    spritePlusOneCheckNewbie.text = "+1帧";
    spritePlusOneCheckNewbie.value = false;
    spritePlusOneCheckNewbie.helpTip = "如果末尾导出有问题，请勾选";
    var groupNoBrainNewbie = quickShotPanelNewbie.add("group", undefined, { name: "groupNoBrainNewbie" });
    groupNoBrainNewbie.orientation = "row";
    groupNoBrainNewbie.alignChildren = ["left", "center"];
    groupNoBrainNewbie.spacing = 6;
    groupNoBrainNewbie.margins = 0;
    var noBrainMarkerButtonNewbie = groupNoBrainNewbie.add("button", undefined, undefined, { name: "noBrainMarkerButtonNewbie" });
    noBrainMarkerButtonNewbie.text = "静帧标记";
    noBrainMarkerButtonNewbie.preferredSize.width = 90;
    var btnNoBrainHelpNewbie = groupNoBrainNewbie.add("button", undefined, "?", { name: "btnNoBrainHelpNewbie" });
    btnNoBrainHelpNewbie.preferredSize = [20, 20];
    var noBrainFirstCheckNewbie = groupNoBrainNewbie.add("checkbox", undefined, undefined, { name: "noBrainFirstCheckNewbie" });
    noBrainFirstCheckNewbie.text = "首帧";
    noBrainFirstCheckNewbie.value = false;
    var noBrainCurrentCheckNewbie = groupNoBrainNewbie.add("checkbox", undefined, undefined, { name: "noBrainCurrentCheckNewbie" });
    noBrainCurrentCheckNewbie.text = "当前";
    noBrainCurrentCheckNewbie.value = false;
    
    var group7Newbie = tabNewbie.add("group", undefined, { name: "group7Newbie" });
    group7Newbie.orientation = "row";
    group7Newbie.alignChildren = ["center", "center"];
    group7Newbie.spacing = 6;
    group7Newbie.margins = [0, 10, 0, 10];
    group7Newbie.alignment = ["fill", "top"];
    var webSettingPanelNewbie = tabNewbie.add("panel", undefined, undefined, { name: "webSettingPanelNewbie" });
    webSettingPanelNewbie.text = "导出类型";
    webSettingPanelNewbie.orientation = "column";
    webSettingPanelNewbie.alignChildren = ["center", "top"];
    webSettingPanelNewbie.spacing = 3;
    webSettingPanelNewbie.margins = 10;
    webSettingPanelNewbie.alignment = ["fill", "top"];
    var group7NewbieInner = webSettingPanelNewbie.add("group", undefined, { name: "group7NewbieInner" });
    group7NewbieInner.orientation = "row";
    group7NewbieInner.alignChildren = ["center", "center"];
    group7NewbieInner.spacing = 6;
    group7NewbieInner.margins = 0;
    group7NewbieInner.alignment = ["fill", "top"];
    var webRadioNewbie = group7NewbieInner.add("radiobutton", undefined, undefined, { name: "webRadioNewbie" });
    webRadioNewbie.text = "网页动画";
    webRadioNewbie.value = true;
    var cocosRadioNewbie = group7NewbieInner.add("radiobutton", undefined, undefined, { name: "cocosRadioNewbie" });
    cocosRadioNewbie.text = "Cocos";
    var canvasRadioNewbie = group7NewbieInner.add("radiobutton", undefined, undefined, { name: "canvasRadioNewbie" });
    canvasRadioNewbie.text = "Canvas";
    var btnCanvasHelpNewbie = group7NewbieInner.add("button", undefined, "?", { name: "btnCanvasHelpNewbie" });
    btnCanvasHelpNewbie.preferredSize = [20, 20];
    var detailSettingPanelNewbie = webSettingPanelNewbie.add("panel", undefined, undefined, { name: "detailSettingPanelNewbie" });
    detailSettingPanelNewbie.text = "详细设置";
    detailSettingPanelNewbie.orientation = "column";
    detailSettingPanelNewbie.alignChildren = ["center", "top"];
    detailSettingPanelNewbie.spacing = 3;
    detailSettingPanelNewbie.margins = 10;
    detailSettingPanelNewbie.alignment = ["fill", "top"];
    var group8Newbie = detailSettingPanelNewbie.add("group", undefined, { name: "group8Newbie" });
    group8Newbie.orientation = "row";
    group8Newbie.alignChildren = ["left", "center"];
    group8Newbie.spacing = 6;
    group8Newbie.margins = 1;
    group8Newbie.alignment = ["left", "top"];
    var cssAnimNewbie = group8Newbie.add("radiobutton", undefined, undefined, { name: "cssAnimNewbie" });
    cssAnimNewbie.helpTip = "CSS参数动画";
    cssAnimNewbie.text = "普通";
    cssAnimNewbie.value = true;
    var easeAnimNewbie = group8Newbie.add("radiobutton", undefined, undefined, { name: "easeAnimNewbie" });
    easeAnimNewbie.helpTip = "支持更多动画运动曲线";
    easeAnimNewbie.text = "JS动画";
    var frameAnimNewbie = group8Newbie.add("radiobutton", undefined, undefined, { name: "frameAnimNewbie" });
    frameAnimNewbie.helpTip = "CSS动画，但是逐帧记录动画参数";
    frameAnimNewbie.text = "逐帧";
    var webSettingHelpNewbie = group8Newbie.add("button", undefined, "?", { name: "webSettingHelpNewbie" });
    webSettingHelpNewbie.preferredSize = [20, 20];
    var group9Newbie = detailSettingPanelNewbie.add("group", undefined, { name: "group9Newbie" });
    group9Newbie.orientation = "row";
    group9Newbie.alignChildren = ["left", "center"];
    group9Newbie.spacing = 0;
    group9Newbie.margins = 0;
    group9Newbie.alignment = ["left", "top"];
    group9Newbie.visible = false;
    group9Newbie.preferredSize.height = 0;
    group9Newbie.minimumSize.height = 0;
    group9Newbie.maximumSize.height = 0;
    var pxRadioNewbie = group9Newbie.add("radiobutton", undefined, undefined, { name: "pxRadioNewbie" });
    pxRadioNewbie.helpTip = "px";
    pxRadioNewbie.text = "PC";
    pxRadioNewbie.value = false;
    var remRadioNewbie = group9Newbie.add("radiobutton", undefined, undefined, { name: "remRadioNewbie" });
    remRadioNewbie.helpTip = "rem";
    remRadioNewbie.text = "移动";
    var rpxRadioNewbie = group9Newbie.add("radiobutton", undefined, undefined, { name: "rpxRadioNewbie" });
    rpxRadioNewbie.helpTip = "px + rpx";
    rpxRadioNewbie.text = "小程序";
    var allRadioNewbie = group9Newbie.add("radiobutton", undefined, undefined, { name: "allRadioNewbie" });
    allRadioNewbie.helpTip = "px + rem + rpx";
    allRadioNewbie.text = "All";
    allRadioNewbie.value = true;
    var group11Newbie = detailSettingPanelNewbie.add("group", undefined, { name: "group11Newbie" });
    group11Newbie.orientation = "row";
    group11Newbie.alignChildren = ["left", "center"];
    group11Newbie.spacing = 9;
    group11Newbie.margins = 1;
    group11Newbie.alignment = ["left", "top"];
    var enterCheckNewbie = group11Newbie.add("checkbox", undefined, undefined, { name: "enterCheckNewbie" });
    enterCheckNewbie.text = "进场动画";
    enterCheckNewbie.value = true;
    var loopCheckNewbie = group11Newbie.add("radiobutton", undefined, undefined, { name: "loopCheckNewbie" });
    loopCheckNewbie.text = "循环动画";
    loopCheckNewbie.value = true;
    var onceCheckNewbie = group11Newbie.add("radiobutton", undefined, undefined, { name: "onceCheckNewbie" });
    onceCheckNewbie.text = "仅播放一次";
    onceCheckNewbie.value = false;
    var pixelRatioRowNewbie = detailSettingPanelNewbie.add("group", undefined, { name: "pixelRatioRowNewbie" });
    pixelRatioRowNewbie.orientation = "row";
    pixelRatioRowNewbie.alignChildren = ["left", "center"];
    pixelRatioRowNewbie.spacing = 9;
    pixelRatioRowNewbie.margins = 1;
    pixelRatioRowNewbie.alignment = ["left", "top"];
    var standardPixelCheckNewbie = pixelRatioRowNewbie.add("checkbox", undefined, undefined, { name: "standardPixelCheckNewbie" });
    standardPixelCheckNewbie.text = "0.75倍";
    standardPixelCheckNewbie.value = false;
    var halfPixelCheckNewbie = pixelRatioRowNewbie.add("checkbox", undefined, undefined, { name: "halfPixelCheckNewbie" });
    halfPixelCheckNewbie.text = "0.5倍";
    halfPixelCheckNewbie.value = false;
    var panel5Newbie = tabNewbie.add("panel", undefined, undefined, { name: "panel5Newbie" });
    panel5Newbie.text = "数据导出";
    panel5Newbie.orientation = "column";
    panel5Newbie.alignChildren = ["center", "top"];
    panel5Newbie.spacing = 10;
    panel5Newbie.margins = 10;
    panel5Newbie.alignment = ["fill", "top"];
    var exportRowNewbie = panel5Newbie.add("group", undefined, { name: "exportRowNewbie" });
    exportRowNewbie.orientation = "row";
    exportRowNewbie.alignChildren = ["left", "center"];
    exportRowNewbie.spacing = 6;
    var exportButtonNewbie = exportRowNewbie.add("button", undefined, undefined, { name: "exportButtonNewbie" });
    exportButtonNewbie.helpTip = "导出一个单独的项目";
    exportButtonNewbie.text = "导出";
    exportButtonNewbie.preferredSize.width = 260;
    exportButtonNewbie.minimumSize.width = 260;
    exportButtonNewbie.maximumSize.width = 260;
    exportButtonNewbie.alignment = ["left", "top"];
    var btnExportHelpNewbie = exportRowNewbie.add("button", undefined, "?", { name: "btnExportHelpNewbie" });
    btnExportHelpNewbie.preferredSize = [20, 20];
    var autoNoBrainMarkCheckNewbie = panel5Newbie.add("checkbox", undefined, undefined, { name: "autoNoBrainMarkCheckNewbie" });
    autoNoBrainMarkCheckNewbie.text = "自动给无标记预合成加静帧标记";
    autoNoBrainMarkCheckNewbie.value = true;
    var versionNewbie = tabNewbie.add("statictext", undefined, undefined, { name: "versionNewbie" });
    versionNewbie.text = "";
    versionNewbie.alignment = ["center", "top"];
    tabs.selection = tabExport;
    var panelUnifiedRename = tabTools.add("panel", undefined, undefined, { name: "panelUnifiedRename" });
    panelUnifiedRename.text = "修改名称";
    panelUnifiedRename.orientation = "column";
    panelUnifiedRename.alignChildren = ["left", "center"];
    panelUnifiedRename.spacing = 10;
    panelUnifiedRename.margins = 10;
    panelUnifiedRename.alignment = ["fill", "top"];
    var modeGroup = panelUnifiedRename.add("group", undefined, { name: "modeGroup" });
    modeGroup.orientation = "row";
    modeGroup.alignChildren = ["left", "center"];
    var chkToolRenameSrc = modeGroup.add("checkbox", undefined, "源名称", { name: "chkToolRenameSrc" });
    var chkToolRenameLayer = modeGroup.add("checkbox", undefined, "图层名称", { name: "chkToolRenameLayer" });
    var chkToolRenameAuto = modeGroup.add("checkbox", undefined, "自动编号", { name: "chkToolRenameAuto" });
    var unifiedSpacer = modeGroup.add("statictext", undefined, "");
    unifiedSpacer.alignment = ["fill", "center"];
    var panelUnifiedRenameHelp = modeGroup.add("button", undefined, "?", { name: "panelUnifiedRenameHelp" });
    panelUnifiedRenameHelp.preferredSize = [20, 20];
    chkToolRenameSrc.value = true;
    chkToolRenameLayer.value = true;
    chkToolRenameAuto.value = false;
    var rowUnified = panelUnifiedRename.add("group", undefined, { name: "rowUnified" });
    rowUnified.orientation = "row";
    rowUnified.alignChildren = ["fill", "center"];
    var inputToolRename = rowUnified.add("edittext", undefined, "", { name: "inputToolRename" });
    inputToolRename.characters = 30;
    inputToolRename.alignment = ["left", "center"];
    inputToolRename.preferredSize = [180, 24];
    var btnToolRename = rowUnified.add("button", undefined, "更改", { name: "btnToolRename" });
    btnToolRename.alignment = ["right", "center"];
    var panelPrecompTool = tabTools.add("panel", undefined, undefined, { name: "panelPrecompTool" });
    panelPrecompTool.text = "预合成辅助";
    panelPrecompTool.orientation = "column";
    panelPrecompTool.alignChildren = ["fill", "top"];
    panelPrecompTool.spacing = 10;
    panelPrecompTool.margins = 10;
    panelPrecompTool.alignment = ["fill", "top"];
    var precompRow = panelPrecompTool.add("group", undefined, { name: "precompRow" });
    precompRow.orientation = "row";
    precompRow.alignChildren = ["fill", "center"];
    precompRow.alignment = ["fill", "top"];
    var btnPrecompShape = precompRow.add("button", undefined, "形状预合成", { name: "btnPrecompShape" });
    var btnPrecompText = precompRow.add("button", undefined, "文字预合成", { name: "btnPrecompText" });
    btnPrecompShape.alignment = ["left", "center"];
    btnPrecompText.alignment = ["left", "center"];
    var precompSpacer = precompRow.add("statictext", undefined, "");
    precompSpacer.alignment = ["fill", "center"];
    var panelPrecompToolHelp = precompRow.add("button", undefined, "?", { name: "panelPrecompToolHelp" });
    panelPrecompToolHelp.preferredSize = [20, 20];
    var btnUnPrecomp = panelPrecompTool.add("button", undefined, "解除", { name: "btnUnPrecomp" });
    btnUnPrecomp.alignment = ["left", "top"];
    btnUnPrecomp.preferredSize.width = 260;
    var panelParentTools = tabTools.add("panel", undefined, undefined, { name: "panelParentTools" });
    panelParentTools.text = "父子层导出辅助";
    panelParentTools.orientation = "column";
    panelParentTools.alignChildren = ["left", "top"];
    panelParentTools.spacing = 10;
    panelParentTools.margins = 10;
    panelParentTools.alignment = ["fill", "top"];
    var rowParentTools = panelParentTools.add("group", undefined, { name: "rowParentTools" });
    rowParentTools.orientation = "row";
    rowParentTools.alignChildren = ["left", "center"];
    var btnParentToNull = rowParentTools.add("button", undefined, "父层转空对象", { name: "btnParentToNull" });
    var btnFixParentOrder = rowParentTools.add("button", undefined, "父子层自动排列", { name: "btnFixParentOrder" });
    var parentToolsSpacer = rowParentTools.add("statictext", undefined, "");
    parentToolsSpacer.alignment = ["left", "center"];
    var panelParentToolsHelp = rowParentTools.add("button", undefined, "?", { name: "panelParentToolsHelp" });
    panelParentToolsHelp.preferredSize = [20, 20];
    /* 删除遗留的 AutoCrop 工具面板，避免占位导致间隔 */
    var panelQuickTool = tabTools.add("panel", undefined, undefined, { name: "panelQuickTool" });
    panelQuickTool.text = "快捷功能";
    panelQuickTool.orientation = "column";
    panelQuickTool.alignChildren = ["fill", "top"];
    panelQuickTool.spacing = 10;
    panelQuickTool.margins = 10;
    panelQuickTool.alignment = ["fill", "top"];
    var rowWorkAreaBtn = panelQuickTool.add("group", undefined, { name: "rowWorkAreaBtn" });
    rowWorkAreaBtn.orientation = "row";
    rowWorkAreaBtn.alignChildren = ["left", "center"];
    var btnSetWorkArea = rowWorkAreaBtn.add("button", undefined, "设定时长", { name: "btnSetWorkArea" });
    var inputSecondsTool = rowWorkAreaBtn.add("edittext", undefined, "4", { name: "inputSecondsTool" });
    inputSecondsTool.characters = 2;
    var labelSecondsTool = rowWorkAreaBtn.add("statictext", undefined, "秒", { name: "labelSecondsTool" });
    var chkFromCurrentTool = rowWorkAreaBtn.add("checkbox", undefined, "当前", { name: "chkFromCurrentTool" });
    chkFromCurrentTool.value = false;
    var quickToolSpacer = rowWorkAreaBtn.add("statictext", undefined, "");
    quickToolSpacer.alignment = ["fill", "center"];
    var panelQuickToolHelp = rowWorkAreaBtn.add("button", undefined, "?", { name: "panelQuickToolHelp" });
    panelQuickToolHelp.preferredSize = [20, 20];
    var layerTimeRowTool = panelQuickTool.add("group", undefined, { name: "layerTimeRowTool" });
    layerTimeRowTool.orientation = "row";
    layerTimeRowTool.alignChildren = ["left", "center"];
    var btnSetLayerTime = layerTimeRowTool.add("button", undefined, "图层时长", { name: "btnSetLayerTime" });
    var inputLayerSecsTool = layerTimeRowTool.add("edittext", undefined, "2", { name: "inputLayerSecsTool" });
    inputLayerSecsTool.characters = 2;
    var labelLayerSecsTool = layerTimeRowTool.add("statictext", undefined, "秒", { name: "labelLayerSecsTool" });
    var chkLayerFromCurrentTool = layerTimeRowTool.add("checkbox", undefined, "当前", { name: "chkLayerFromCurrentTool" });
    chkLayerFromCurrentTool.value = false;
    var chkLayerPlusOneTool = layerTimeRowTool.add("checkbox", undefined, "+1帧", { name: "chkLayerPlusOneTool" });
    chkLayerPlusOneTool.value = false;
    var loopRowTool = panelQuickTool.add("group", undefined, { name: "loopRowTool" });
    loopRowTool.orientation = "row";
    loopRowTool.alignChildren = ["left", "center"];
    var btnAncientLoop = loopRowTool.add("button", undefined, "重叠循环", { name: "btnAncientLoop" });
    var inputLoopTimes = loopRowTool.add("edittext", undefined, "4", { name: "inputLoopTimes" });
    inputLoopTimes.characters = 2;
    var labelLoopTimesTool = loopRowTool.add("statictext", undefined, "次", { name: "labelLoopTimesTool" });
    var chkLoopEndPlusOne = loopRowTool.add("checkbox", undefined, "+1帧", { name: "chkLoopEndPlusOne" });
    chkLoopEndPlusOne.value = false;
    var headTailRowTool = panelQuickTool.add("group", undefined, { name: "headTailRowTool" });
    headTailRowTool.orientation = "row";
    headTailRowTool.alignChildren = ["left", "center"];
    var btnHeadTailLoop = headTailRowTool.add("button", undefined, "头尾循环", { name: "btnHeadTailLoop" });
    var inputHeadTailSeconds = headTailRowTool.add("edittext", undefined, "4", { name: "inputHeadTailSeconds" });
    inputHeadTailSeconds.characters = 2;
    var labelHeadTailSecondsTool = headTailRowTool.add("statictext", undefined, "秒", { name: "labelHeadTailSecondsTool" });
    var inputHeadTailOverlap = headTailRowTool.add("edittext", undefined, "2", { name: "inputHeadTailOverlap" });
    inputHeadTailOverlap.characters = 2;
    var labelHeadTailOverlapTool = headTailRowTool.add("statictext", undefined, "秒重叠", { name: "labelHeadTailOverlapTool" });
    
    var panelAnchorHelper = tabTools.add("panel", undefined, undefined, { name: "panelAnchorHelper" });
    panelAnchorHelper.text = "锚点设置辅助";
    panelAnchorHelper.orientation = "column";
    panelAnchorHelper.alignChildren = ["fill", "top"];
    panelAnchorHelper.spacing = 8;
    panelAnchorHelper.margins = 10;
    panelAnchorHelper.alignment = ["fill", "top"];
    var anchorMainRow = panelAnchorHelper.add("group", undefined, { name: "anchorMainRow" });
    anchorMainRow.orientation = "row";
    anchorMainRow.alignChildren = ["left", "top"];
    anchorMainRow.spacing = 4;
    anchorMainRow.alignment = ["fill", "top"];
    var anchorLeft = anchorMainRow.add("group", undefined, { name: "anchorLeft" });
    anchorLeft.orientation = "column";
    anchorLeft.alignChildren = ["fill", "top"];
    var btnAnchorExtract = anchorLeft.add("button", undefined, "复制锚点", { name: "btnAnchorExtract" });
    var btnAnchorApply = anchorLeft.add("button", undefined, "粘贴锚点", { name: "btnAnchorApply" });
    var anchorRight = anchorMainRow.add("group", undefined, { name: "anchorRight" });
    anchorRight.orientation = "column";
    anchorRight.alignChildren = ["left", "top"];
    anchorRight.spacing = 6;
    var anchorRow1 = anchorRight.add("group", undefined, { name: "anchorRow1" });
    anchorRow1.orientation = "row";
    var btnAnchorTL = anchorRow1.add("button", undefined, "↖", { name: "btnAnchorTL" });
    var btnAnchorTC = anchorRow1.add("button", undefined, "↑", { name: "btnAnchorTC" });
    var btnAnchorTR = anchorRow1.add("button", undefined, "↗", { name: "btnAnchorTR" });
    btnAnchorTL.preferredSize = btnAnchorTC.preferredSize = btnAnchorTR.preferredSize = [22, 22];
    var anchorRow2 = anchorRight.add("group", undefined, { name: "anchorRow2" });
    anchorRow2.orientation = "row";
    var btnAnchorML = anchorRow2.add("button", undefined, "←", { name: "btnAnchorML" });
    var btnAnchorMC = anchorRow2.add("button", undefined, "●", { name: "btnAnchorMC" });
    var btnAnchorMR = anchorRow2.add("button", undefined, "→", { name: "btnAnchorMR" });
    btnAnchorML.preferredSize = btnAnchorMC.preferredSize = btnAnchorMR.preferredSize = [22, 22];
    var anchorRow3 = anchorRight.add("group", undefined, { name: "anchorRow3" });
    anchorRow3.orientation = "row";
    var btnAnchorBL = anchorRow3.add("button", undefined, "↙", { name: "btnAnchorBL" });
    var btnAnchorBC = anchorRow3.add("button", undefined, "↓", { name: "btnAnchorBC" });
    var btnAnchorBR = anchorRow3.add("button", undefined, "↘", { name: "btnAnchorBR" });
    btnAnchorBL.preferredSize = btnAnchorBC.preferredSize = btnAnchorBR.preferredSize = [22, 22];
    var anchorHelperSpacer = anchorMainRow.add("statictext", undefined, "");
    anchorHelperSpacer.alignment = ["fill", "top"];
    var panelAnchorHelperHelp = anchorMainRow.add("button", undefined, "?", { name: "panelAnchorHelperHelp" });
    panelAnchorHelperHelp.preferredSize = [20, 20];
    return {
        scaleHalfToImageButton: scaleHalfToImageButton,
        scaleHalfToCompoundButton: scaleHalfToCompoundButton,
        btnHalfCompHelp: btnHalfCompHelp,
        scaleHalfToImageButtonNewbie: scaleHalfToImageButtonNewbie,
        scaleHalfToCompoundButtonNewbie: scaleHalfToCompoundButtonNewbie,
        btnHalfCompHelpNewbie: btnHalfCompHelpNewbie,
        frameNum: frameNum,
        btnFrameNumHelp: btnFrameNumHelp,
        loopSprite: loopSprite,
        spriteFromCurrentCheck: spriteFromCurrentCheck,
        spritePlusOneCheck: spritePlusOneCheck,
        quickLoopSprite: quickLoopSprite,
        addMarkerButton: addMarkerButton,
        removeMarkerButton: removeMarkerButton,
        spriteMarkerButton: spriteMarkerButton,
        btnSpriteMarkerHelp: btnSpriteMarkerHelp,
        noBrainMarkerButton: noBrainMarkerButton,
        btnNoBrainHelp: btnNoBrainHelp,
        noBrainFirstCheck: noBrainFirstCheck,
        noBrainCurrentCheck: noBrainCurrentCheck,
        autoNoBrainMarkCheck: autoNoBrainMarkCheck,
        spriteMarkerButtonNewbie: spriteMarkerButtonNewbie,
        btnSpriteMarkerHelpNewbie: btnSpriteMarkerHelpNewbie,
        quickLoopSpriteNewbie: quickLoopSpriteNewbie,
        spriteFromCurrentCheckNewbie: spriteFromCurrentCheckNewbie,
        spritePlusOneCheckNewbie: spritePlusOneCheckNewbie,
        noBrainMarkerButtonNewbie: noBrainMarkerButtonNewbie,
        btnNoBrainHelpNewbie: btnNoBrainHelpNewbie,
        noBrainFirstCheckNewbie: noBrainFirstCheckNewbie,
        noBrainCurrentCheckNewbie: noBrainCurrentCheckNewbie,
        autoNoBrainMarkCheckNewbie: autoNoBrainMarkCheckNewbie,
        btnSpriteCropMarkNewbie: btnSpriteCropMarkNewbie,
        btnStillCropMarkNewbie: btnStillCropMarkNewbie,
        btnSpriteCropMarkHelpNewbie: btnSpriteCropMarkHelpNewbie,
        spriteMarkLoopNewbie: spriteMarkLoopNewbie,
        spriteMarkCurrentNewbie: spriteMarkCurrentNewbie,
        spriteMarkPlusOneNewbie: spriteMarkPlusOneNewbie,
        btnMarkAnchorCenterNewbie: btnMarkAnchorCenterNewbie,
        btnTimelineCropNewbie: btnTimelineCropNewbie,
        btnTimelineCropHelpNewbie: btnTimelineCropHelpNewbie,
        simpleAddMarkerButton: simpleAddMarkerButton,
        addMarkerUseEmptyMarkersButton: addMarkerUseEmptyMarkersButton,
        addMarkerUseNoEmptyMarkersButton: addMarkerUseNoEmptyMarkersButton,
        addJsonStartLoopButton: addJsonStartLoopButton,
        addJsonEndLoopButton: addJsonEndLoopButton,
        eventName: eventName,
        addEventMarkerButton: addEventMarkerButton,
        removeEventMarkerButton: removeEventMarkerButton,
        exportMp4: exportMp4,
        autoCollectExportComp: autoCollectExportComp,
        webRadio: webRadio,
        cocosRadio: cocosRadio,
        canvasRadio: canvasRadio,
        btnCanvasHelp: btnCanvasHelp,
        webSettingPanel: webSettingPanel,
        webSettingHelp: webSettingHelp,
        cssAnim: cssAnim,
        easeAnim: easeAnim,
        frameAnim: frameAnim,
        pxRadio: pxRadio,
        remRadio: remRadio,
        rpxRadio: rpxRadio,
        allRadio: allRadio,
        webRadioNewbie: webRadioNewbie,
        cocosRadioNewbie: cocosRadioNewbie,
        canvasRadioNewbie: canvasRadioNewbie,
        btnCanvasHelpNewbie: btnCanvasHelpNewbie,
        webSettingPanelNewbie: webSettingPanelNewbie,
        webSettingHelpNewbie: webSettingHelpNewbie,
        cssAnimNewbie: cssAnimNewbie,
        easeAnimNewbie: easeAnimNewbie,
        frameAnimNewbie: frameAnimNewbie,
        pxRadioNewbie: pxRadioNewbie,
        remRadioNewbie: remRadioNewbie,
        rpxRadioNewbie: rpxRadioNewbie,
        allRadioNewbie: allRadioNewbie,
        enterCheckNewbie: enterCheckNewbie,
        loopCheckNewbie: loopCheckNewbie,
        onceCheckNewbie: onceCheckNewbie,
        standardPixelCheckNewbie: standardPixelCheckNewbie,
        halfPixelCheckNewbie: halfPixelCheckNewbie,
        rectangleRadio: rectangleRadio,
        pixelSquareRadio: pixelSquareRadio,
        rowRadio: rowRadio,
        columnRadio: columnRadio,
        enterCheck: enterCheck,
        loopCheck: loopCheck,
        standardPixelCheck: standardPixelCheck,
        halfPixelCheck: halfPixelCheck,
        matteIndepCheck: matteIndepCheck,
        matteSvgCheck: matteSvgCheck,
        exportButton: exportButton,
        btnExportHelp: btnExportHelp,
        exportToMultiInProjectButton: exportToMultiInProjectButton,
        exportToMultiInCompoundButton: exportToMultiInCompoundButton,
        version: version,
        btnAutoCropNewbie: btnAutoCropNewbie,
        btnCropDurationNewbie: btnCropDurationNewbie,
        btnCropDurationHelp: btnCropDurationHelp,
        btnCropDurationHelpNewbie: btnCropDurationHelpNewbie,
        btnMaskCropNewbie: btnMaskCropNewbie,
        btnAutoCropPreferencesNewbie: btnAutoCropPreferencesNewbie,
        btnAnchorCenterNewbie: btnAnchorCenterNewbie,
        exportButtonNewbie: exportButtonNewbie,
        btnExportHelpNewbie: btnExportHelpNewbie,
        versionNewbie: versionNewbie,
        tabTools: tabTools,
        tabSettings: tabSettings,
        btnPluginRelease: btnPluginRelease,
        btnPluginTutorial: btnPluginTutorial,
        panelProjectToolHelp: panelProjectToolHelp,
        panelMemoryToolHelp: panelMemoryToolHelp,
        panel3Help: panel3Help,
        panel4Help: panel4Help,
        extraPanelHelp: extraPanelHelp,
        sitePanelHelp: sitePanelHelp,
        atlasPanelHelp: atlasPanelHelp,
        panelUnifiedRenameHelp: panelUnifiedRenameHelp,
        panelPrecompToolHelp: panelPrecompToolHelp,
        panelParentToolsHelp: panelParentToolsHelp,
        panelQuickToolHelp: panelQuickToolHelp,
        panelAnchorHelperHelp: panelAnchorHelperHelp,
        chkToolRenameSrc: chkToolRenameSrc,
        chkToolRenameLayer: chkToolRenameLayer,
        chkToolRenameAuto: chkToolRenameAuto,
        inputToolRename: inputToolRename,
        btnToolRename: btnToolRename,
        btnPrecompShape: btnPrecompShape,
        btnPrecompText: btnPrecompText,
        btnUnPrecomp: btnUnPrecomp,
        btnAutoCrop: btnAutoCrop,
        btnCropDuration: btnCropDuration,
        btnMaskCrop: btnMaskCrop,
        btnAutoCropPreferences: btnAutoCropPreferences,
        btnAnchorCenter: btnAnchorCenter,
        btnFixParentOrder: btnFixParentOrder,
        btnParentToNull: btnParentToNull,
        btnProjectExportMove: btnProjectExportMove,
        btnDeleteUnusedTool: btnDeleteUnusedTool,
        chkTraverseTool: chkTraverseTool,
        btnSetWorkArea: btnSetWorkArea,
        inputSecondsTool: inputSecondsTool,
        chkFromCurrentTool: chkFromCurrentTool,
        btnSetLayerTime: btnSetLayerTime,
        inputLayerSecsTool: inputLayerSecsTool,
        chkLayerFromCurrentTool: chkLayerFromCurrentTool,
        chkLayerPlusOneTool: chkLayerPlusOneTool,
        btnAncientLoop: btnAncientLoop,
        inputLoopTimes: inputLoopTimes,
        chkLoopEndPlusOne: chkLoopEndPlusOne,
        btnPurge: btnPurge,
        autoCheckTool: autoCheckTool,
        autoInputTool: autoInputTool,
        btnHeadTailLoop: btnHeadTailLoop,
        inputHeadTailSeconds: inputHeadTailSeconds,
        inputHeadTailOverlap: inputHeadTailOverlap,
        btnAnchorTL: btnAnchorTL,
        btnAnchorTC: btnAnchorTC,
        btnAnchorTR: btnAnchorTR,
        btnAnchorML: btnAnchorML,
        btnAnchorMC: btnAnchorMC,
        btnAnchorMR: btnAnchorMR,
        btnAnchorBL: btnAnchorBL,
        btnAnchorBC: btnAnchorBC,
        btnAnchorBR: btnAnchorBR,
        btnAnchorExtract: btnAnchorExtract,
        btnAnchorApply: btnAnchorApply
    };
}
function showVersionDialog(versionString, versionUrl) {
    var mainWin = new Window('palette', undefined, undefined, { resizeable: true });
    mainWin.text = '检测到存在新版本';
    mainWin.preferredSize.width = 230;
    mainWin.preferredSize.height = 100;
    mainWin.orientation = 'column';
    mainWin.alignChildren = ['center', 'top'];
    mainWin.spacing = 10;
    mainWin.margins = 10;
    var statictext1 = mainWin.add('statictext', undefined, undefined, { name: 'statictext1' });
    statictext1.text = '请拷贝地址去浏览器下载最新版本，如发现问题请联系张志明（hzzhangzhm@corp.netease.com）';
    var editUrl = mainWin.add('edittext {properties: {name: "editUrl"}}');
    editUrl.text = 'http';
    editUrl.alignment = ['fill', 'top'];
    var btnClose = mainWin.add('button', undefined, undefined, { name: 'btnClose' });
    btnClose.text = '下载并关闭';
    mainWin.text = mainWin.text + ' ' + versionString;
    editUrl.text = versionUrl;
    btnClose.onClick = function () {
        system.callSystem('C:/Program Files/Internet Explorer/iexplore.exe ' + versionUrl);
        mainWin.close();
    };
    return mainWin;
}
