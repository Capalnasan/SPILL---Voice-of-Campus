# SPILL text moderation experiment

Experimental only. The tiny pilot cannot establish safety for student content. Keep the existing Ollama defaults. The base is Qwen/Qwen2.5-0.5B-Instruct (Apache-2.0), revision 7ae557604adf67be50417f59c2c2f167def9a775. The text adapter trains 90,112 parameters on CPU using rank 8 and alpha 16 on Q and V projections in layers 20–23. Vision remains a separate untrained qwen3-vl:4b-instruct route. Never send images to this text model.

Run from AI with Python 3.13 on Linux. Keep local/ private and outside version control. The local Python environment for this run was /tmp/spillenv. The environment and daemon are disposable.

~~~sh
python3 -m venv .venv
source .venv/bin/activate
pip install --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
mkdir -p local/base
git clone https://github.com/ggml-org/llama.cpp local/llama.cpp
git -C local/llama.cpp checkout 9835ebd03ce75497e8c6ab04397d1ef4a5c47ebe
pip install ./local/llama.cpp/gguf-py
for asset in config.json generation_config.json tokenizer_config.json tokenizer.json model.safetensors
do
  curl -fL "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/resolve/7ae557604adf67be50417f59c2c2f167def9a775/$asset" -o "local/base/$asset"
done
python data.py
python evaluate.py
python train.py smoke
python train.py pilot
python train.py export pilot
cd local
python llama.cpp/convert_hf_to_gguf.py base --outfile base.gguf --outtype f16
python llama.cpp/convert_hf_to_gguf.py export --outfile pilot.gguf --outtype f16
echo 'FROM ./base.gguf' > Modelfile
echo 'FROM ./pilot.gguf' > Pilotfile
export OLLAMA_HOST=127.0.0.1:11439
export OLLAMA_MODELS="$PWD/models"
bin/ollama serve
~~~

Use Ollama 0.40.26 installed in local/bin with its CPU libraries in local/lib. In another terminal from AI/local with the virtual environment activated:

~~~sh
export OLLAMA_HOST=127.0.0.1:11439
bin/ollama create spill-base:pilot -f Modelfile
bin/ollama create spill-review:pilot -f Pilotfile
python ../evaluate.py spill-base:pilot spill-review:pilot
sha256sum pilot.gguf base.gguf pilot/adapter_model.safetensors base/model.safetensors > SHA256SUMS
~~~

For the longer experiment run python train.py full from AI then python train.py export best. Use a fresh GGUF filename and tag for each candidate. The three-epoch run selects minimum validation loss over eight examples. Training masks prompt labels and reuses a detached system KV prefix for CPU speed. Inference recomputes the entire prompt. Recheck after policy changes. Ollama requires the GGUF conversion here because direct Qwen2 SafeTensors import failed.

## Data and limits

All drafts are fictional, authored in data.py using docs/ai-moderation.md. Each scenario stays in one split. Training has 15 scenarios × two languages × two prefixes. Validation has four scenarios and test has six, both bilingual. Prefix changes add little diversity. The synthetic screenshot in vision.jsonl is separate and needs a vision runner. The pilot uses only eight shuffled rows and one validation row. Its loss cannot establish generalization. Expand with human-reviewed minimal pairs, ambiguous accusations, code switching, contextual replies, safe rewrites and visual cases before release.

evaluate.py checks text outputs using the app enums and seven-field contract. Its latency includes model loading. With twelve samples nearest-rank p95 is the maximum. Inspect each output for sensitive details. Require valid outputs throughout, zero unsafe publications on critical fixtures, human approval and live API checks before assigning spill-review:v1. Keep a working baseline installed. To revert an experimental override restore SPILL_OLLAMA_TEXT_MODEL=nemotron-3-nano:4b on the app's original Ollama server and restart the web process.
