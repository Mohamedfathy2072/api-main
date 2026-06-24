/**
 * Slider routes.
 *
 * Mounted at `/api` in app.js, so full paths are `/api/slider` and `/api/slider/:id`.
 * The toggle-hidden sub-route is a convenience endpoint for the admin dashboard's
 * inline visibility toggle — avoids sending a full PATCH payload just to flip isHidden.
 */
const express = require("express");
const sliderController = require("../controllers/slider");
const router = express.Router();

router.post("/slider", sliderController.createSlider);

router.get("/slider", sliderController.getAll);

router.patch("/slider/:id", sliderController.editOne);

router.patch("/slider/:id/toggle-hidden", sliderController.toggleHidden);

router.delete("/slider/:id", sliderController.deleteOne);
module.exports = router;
