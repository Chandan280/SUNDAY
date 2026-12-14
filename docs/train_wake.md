# Training a "Hey Sunday" wake word (free)

Sunday uses openWakeWord. Until a custom model exists it listens for the bundled **"Hey Jarvis"**.

Why it isn't trained on the Mac: training needs thousands of synthetic clips (Piper TTS) and a large negative-audio dataset (~10+ GB), plus a GPU for an hour. The free Colab notebook provides both.

1. Open the openWakeWord repo on GitHub → `notebooks/automatic_model_training.ipynb` → *Open in Colab*.
2. Runtime → Change runtime type → **T4 GPU** (free).
3. Set `target_word = "hey sunday"` and run all cells (~45–60 min).
4. Download the resulting `hey_sunday.onnx`.
5. Save it as `~/Library/Application Support/Sunday/models/wake/hey_sunday.onnx`, then run `sunday restart`.
6. Check: `sunday doctor` shows *wake word: hey sunday*. Run `sunday diag voice --wake` and adjust `wake_threshold` (default 0.5) in Settings if needed.
