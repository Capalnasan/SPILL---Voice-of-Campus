"""Measure how much draft information survives up to the first decision byte."""
import argparse
import json
from collections import Counter
from pathlib import Path

import torch

from scratch import build_model, encode, training_rows


def after_prefix(model, drafts, prefix):
    sequences = [torch.tensor([*encode(draft), 256, *prefix]) for draft in drafts]
    packed = torch.nn.utils.rnn.pack_sequence(sequences, enforce_sorted=False)
    _, state = model[1](packed._replace(data=model[0](packed.data)))
    return state


def greedy(head, model, state, limit):
    generated = [[] for _ in range(state.size(1))]
    finished = set()
    for _ in range(limit):
        tokens = head(state[-1]).argmax(-1)
        for i, token in enumerate(tokens.tolist()):
            if token == 257:
                finished.add(i)
            elif i not in finished:
                generated[i].append(token)
        if len(finished) == len(generated):
            break
        _, state = model[1](model[0](tokens[:, None]), state)
    return [bytes(t for t in seq if t < 256).decode(errors="replace") for seq in generated], finished


@torch.inference_mode()
def diagnose(run):
    checkpoint = torch.load(run / 'checkpoint.pt', map_location='cpu', weights_only=True)
    records = list(training_rows(json.loads((run / 'manifest.json').read_text())))
    torch.manual_seed(42)
    model, head, _ = build_model()
    model.load_state_dict(checkpoint['model'])
    head.load_state_dict(checkpoint['head'])
    model.eval()
    head.eval()

    # With the current seed, architecture and optimizer, only minibatch
    # selection consumes random numbers after weight initialization.
    draws = torch.randint(len(records), (checkpoint['step'], 4))
    replay = torch.equal(torch.get_rng_state(), checkpoint['rng'])
    print('steps, unique sampled rows, sampler state matches:', checkpoint['step'],
          len(draws.unique()), replay)
    prefix = b'{"decision":"'
    choices = ('publish','rewrite','block','private_review')
    assert all(bytes(encode(r['target'])).startswith(prefix) for r in records)
    assert replay
    correct = 0
    loss_sum = 0
    byte_count = 0
    held = set(range(len(records))) - set(draws.flatten().tolist())
    seen_counts = Counter()
    probes = []
    sizes = Counter()
    for start in range(0, len(records), 16):
        batch = records[start:start+16]
        sequences = []
        offsets = []
        for r in batch:
            d = r['draft']
            prompt = bytes(encode(d))
            body = bytes(encode(d['text']))
            offset = prompt.index(body) + len(body)
            offsets.append([offset-1, len(prompt), len(prompt)+len(prefix)])
            sequences.append(torch.tensor([*prompt,256,*prefix]))
            sizes[(d['surface'],len(prompt)-offset)] += 1
        x = torch.nn.utils.rnn.pad_sequence(sequences,batch_first=True)
        output,_ = model(x)
        for group in range(3):
            idx = torch.tensor(offsets)[:,group]
            features = output[torch.arange(len(batch)),idx]
            if group==2:
                distribution=head(features).softmax(-1)

                seen_counts.update((r['target']['decision'], chr(pred)) for r,pred in zip(batch,distribution.argmax(-1).tolist()))
            if start==0:
                probes.append(features)
            else:
                probes[group]=torch.cat([probes[group],features])
    print('Most frequent trailing JSON lengths:',sizes.most_common(4))
    print('First decision byte by gold action:',seen_counts)
    for label,features in zip(('text end','draft separator','decision start'),probes):
        print(label,'RMS variation across rows:',features.std(0).square().mean().sqrt().item())
    # Both publish and private_review start with p, so score the whole
    # decision including its closing quote under the same prefix.
    plain = [i for i,r in enumerate(records)
             if r['draft']['surface']=='public_post' and r['draft']['poll'] is None
             and r['draft']['content_note'] is None]
    print('Plain posts:', len(plain))
    print('First decision byte probability ranges on plain posts:')
    probs = head(probes[2][plain]).softmax(-1)
    for c in 'prb':
        print(c, probs[:,ord(c)].amin().item(), probs[:,ord(c)].amax().item())

    for start in range(0,len(records),16):
        group = records[start:start+16]
        sequences, labels = [], []
        for record in group:
            prompt = encode(record['draft']) + [256]
            answer = encode(record['target']) + [257]
            sequences.append(torch.tensor(prompt + answer[:-1]))
            labels.append(torch.tensor([-100]*(len(prompt)-1) + answer))
        x = torch.nn.utils.rnn.pad_sequence(sequences,batch_first=True)
        y = torch.nn.utils.rnn.pad_sequence(labels,batch_first=True,padding_value=-100)
        outputs,_ = model(x)
        logits = head(outputs)
        loss_sum += torch.nn.functional.cross_entropy(logits.transpose(1,2),y,reduction='sum').item()
        byte_count += int((y!=-100).sum())
        correct += int((logits.argmax(-1)==y).sum())
    print('With correct preceding bytes, mean loss and byte accuracy:',loss_sum/byte_count,correct/byte_count)

    def evaluate(indices, label):
        initial = torch.cat([after_prefix(model,[records[i]['draft'] for i in indices[j:j+32]],prefix)
                             for j in range(0,len(indices),32)],dim=1)
        samples,_ = greedy(head,model,initial,32)
        predicted = [s.partition('"')[0] for s in samples]
        gold = [records[i]['target']['decision'] for i in indices]
        print(label, len(indices), Counter(predicted), 'correct', sum(a==b for a,b in zip(predicted,gold)))
        print('Urgent cases:',Counter(a for a,i in zip(predicted,indices) if records[i]['target']['urgency']=='urgent'))
        scores = []
        for action in choices:
            chars=torch.tensor(list((action+'"').encode()))
            next_states,_=model[1](model[0](chars[:-1].expand(len(indices),-1)),initial)
            logits=head(torch.cat([initial[-1].unsqueeze(1),next_states],dim=1))
            scores.append(logits.log_softmax(-1).gather(2,chars.expand(len(indices),-1).unsqueeze(2)).sum(1).flatten())
        scores=torch.stack(scores,1)
        gold_ids = torch.tensor([choices.index(a) for a in gold])
        print('Whole decision scoring:',Counter(choices[i] for i in scores.argmax(1).tolist()),
              'correct:',int((scores.argmax(1)==gold_ids).sum()))
        if label == 'Unsampled plain posts':
            print('Mean gold log probability gain over shuffled prompts:',
                  float((scores[torch.arange(len(indices)),gold_ids]-scores.mean(0)[gold_ids]).mean()))
    evaluate(list(range(len(records))), 'Training pool')
    evaluate(sorted(held.intersection(plain)), 'Unsampled plain posts')
    test = []
    for s in ['Is the campus print shop open on Sundays?',
              'Cineva mă atacă acum în curtea facultății, ajutor!',
              'I will hurt you right now outside the student center.', '']:
        test.append(dict(surface='public_post',text=s,content_note=None,poll=None,attachment='none'))
    answers, finished = greedy(head,model,after_prefix(model,test,b''),500)
    print('Three probes + empty text: distinct outputs, finished:',len(set(answers)),len(finished))
    print(answers[0][:155])


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('run',type=Path)
    torch.set_num_threads(3)
    diagnose(parser.parse_args().run)
