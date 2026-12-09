# Tyre photos

The site looks for a photo in this order:
1. `images/ITEM-CODE.jpg`        one specific tyre, e.g. `images/NK-1001.jpg`
2. `images/models/MODEL.jpg`     one photo shared by every size of the same model
3. the built-in tyre illustration

The model is read from the Tyre Description (size, load/speed index and brand are removed), so
`Michelin Energy Saver 91V` and `Michelin Energy Saver 94W XL` share `images/models/michelin-energy-saver.jpg`.
File name = brand + model, lower case, spaces and symbols replaced with `-`. The admin page (footer > Stock import)
lists the exact file names for the stock you upload. An optional `Model` column in stock.csv overrides the guess.

Tips: square (about 800 x 800 px), tyre centred on a white background, under 150 KB, .jpg only.
