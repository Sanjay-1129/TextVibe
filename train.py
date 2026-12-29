import re, json, numpy as np, pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.svm import LinearSVC
from sklearn.metrics import accuracy_score, f1_score, classification_report

LABELS = ["sadness", "joy", "love", "anger", "fear", "surprise"]

def tokens(text):
    # MUST match the JavaScript tokenizer in index.html
    t = str(text).lower().replace("'", "")
    uni = re.findall(r"[a-z]+", t)
    return uni + [uni[i] + " " + uni[i+1] for i in range(len(uni) - 1)]

df = pd.read_csv("/mnt/user-data/uploads/text.csv").drop(columns=["Unnamed: 0"])
df["text"] = df["text"].astype(str).str.strip()
df = df[df["text"] != ""].drop_duplicates(subset=["text", "label"])
print("rows after cleaning:", len(df))

# Group by exact text so identical sentences never sit in two splits
g = df.groupby("text")["label"].agg(lambda s: s.mode().iloc[0]).reset_index()
tr, rest = train_test_split(g, test_size=0.30, stratify=g["label"], random_state=42)
va, te = train_test_split(rest, test_size=0.50, stratify=rest["label"], random_state=42)
Xtr, ytr = tr["text"], tr["label"]
Xva, yva = va["text"], va["label"]
Xte, yte = te["text"], te["label"]
print("train/val/test:", len(Xtr), len(Xva), len(Xte))

vec = TfidfVectorizer(analyzer=tokens, sublinear_tf=True, min_df=3, max_features=30000)
Atr = vec.fit_transform(Xtr)
Ava = vec.transform(Xva)
Ate = vec.transform(Xte)
print("features:", Atr.shape[1])

clf = LinearSVC(C=0.5, class_weight="balanced", max_iter=5000)
clf.fit(Atr, ytr)

pva = clf.predict(Ava)
print("VAL  acc %.4f  macroF1 %.4f" % (accuracy_score(yva, pva), f1_score(yva, pva, average="macro")))
pte = clf.predict(Ate)
acc = accuracy_score(yte, pte); mf1 = f1_score(yte, pte, average="macro")
print("TEST acc %.4f  macroF1 %.4f" % (acc, mf1))
print(classification_report(yte, pte, target_names=LABELS, digits=4))

# Uncertainty margin chosen on VALIDATION only
sv = clf.decision_function(Ava)
s = np.sort(sv, axis=1)
margin_va = s[:, -1] - s[:, -2]
correct_va = (pva == yva.values)
best = None
for th in np.arange(0.0, 1.0001, 0.02):
    keep = margin_va >= th
    if keep.sum() < 100: continue
    a = correct_va[keep].mean()
    cov = keep.mean()
    if cov >= 0.6 and (best is None or a > best[1]):
        best = (th, a, cov)
th = float(best[0]) if best else 0.1
st = clf.decision_function(Ate)
ss = np.sort(st, axis=1)
mte = ss[:, -1] - ss[:, -2]
keep_te = mte >= th
print("uncertain threshold (val):", round(th, 2),
      "| test coverage %.4f" % keep_te.mean(),
      "| test acc on confident %.4f" % (pte[keep_te] == yte.values[keep_te]).mean())

# Export model for the browser
idf = vec.idf_.tolist()
vocab = {k: int(v) for k, v in vec.vocabulary_.items()}
model = {
    "labels": LABELS,
    "vocab": vocab,
    "idf": [round(x, 6) for x in idf],
    "coef": [[round(float(x), 6) for x in row] for row in clf.coef_],
    "intercept": [round(float(x), 6) for x in clf.intercept_],
    "uncertain_margin": round(th, 4),
}
with open("model.js", "w") as f:
    f.write("window.EMOTION_MODEL = " + json.dumps(model, separators=(",", ":")) + ";\n")

metrics = {
    "train_rows": int(len(Xtr)), "val_rows": int(len(Xva)), "test_rows": int(len(Xte)),
    "features": int(Atr.shape[1]), "model": "LinearSVC (C=0.5, class_weight=balanced)",
    "test_accuracy": round(float(acc), 4), "test_macro_f1": round(float(mf1), 4),
    "uncertain_margin": round(th, 4),
    "test_coverage_confident": round(float(keep_te.mean()), 4),
    "test_accuracy_on_confident": round(float((pte[keep_te] == yte.values[keep_te]).mean()), 4),
    "label_source": "hashtag/weak labels (CARER-style dataset)",
}
with open("metrics.json", "w") as f:
    json.dump(metrics, f, indent=2)
print(json.dumps(metrics, indent=2))
