const express = require("express");
const statementController = require("../controllers/statement");

const router = express.Router();

router.post("/statements/preview", statementController.previewStatement);
router.post("/statements", statementController.createStatement);
router.get("/statements", statementController.listStatements);
router.get("/statements/:id", statementController.getStatement);
router.post("/statements/:id/resend", statementController.resendStatement);
router.patch("/statements/:id/payment", statementController.setStatementPayment);

module.exports = router;
