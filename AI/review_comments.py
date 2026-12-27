import json
import re
from collections import Counter
from pathlib import Path

allowed = set("""
a ai al ale am ar are asa asta astia ati au avea avem bine bun buna ca care ce cel ceva chiar cine cum cu da daca dar de din doar dupa e ea ei el este esti eu exista fac face faci fapt fi fie fost foarte frumos greu hai iar in la le lor lumea mai mare ma mi mult ne nimic nici noi nu o oameni pe pentru poate prea sa se si sunt sau te tot tu un una unde va voi vrem zic
acest aceasta acestia aceste acum adevarat adica ai aici alt alta cam cand cat ceva clar cred cuvinte despre din doar domnul doua era fara fel fiecare fost iar intre isi la lasati lui mai mult multa multe numai om pentru prin prost proasta prosti prostie prostii rau respect rusine sa scrie scris spune spuneți tare toate toti trebuie unul voi vorbesti vorbeste
femeie femei femeile barbat barbatii fata fete fetele baiat copiii copil drept drepturi egal egale munca loc viata lume scoala acasa niciodata nimeni dragoste merita mama tata oameni omul persoana persoane fata frumoasa urat urata buna
fotbal echipa meci joc joaca jucator jucatori an arbitru gol bravo foarte bine bani tara lumea asta dracu naiba idiot idiotule tampit nesimtit rahat penibil jalnic idiotii prostule prostilor
si şi și să că în când dacă fără aşa așa rău bună frumoasă viață ești eşti sunt îmi își între după decât toți toată țară țara femeile bărbat bărbații băiat fată școală știe știu nu prea mai foarte
""".split())
counts = Counter()
seen = set()
with Path("local/comments-approved.jsonl").open("w") as out:
    for line in Path("local/comments-review.jsonl").open():
        row = json.loads(line)
        value = re.sub(r"\[redacted\]", "", row["text"]).strip().lower()
        row["text"] = value
        if not re.fullmatch(r"[a-zăâîșțşţ ,.?!]+", value):
            continue
        words = re.findall(r"\w+", value)
        if len(set(words)) < 3 or not set(words) <= allowed or value in seen:
            continue
        seen.add(value)
        counts[row["source"],row["label"]] += 1
        print(json.dumps(row), file=out)
print(counts)
