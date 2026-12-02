const express = require("express");
const { executeCode } = require("./codeExecutionController");

const router = express.Router();

router.post("/execute", executeCode);

module.exports = router;
