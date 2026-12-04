# DEV — État vérifié le 4 décembre 2026

[Commandes Terraform](MIGRATION.md) · [Architecture](README.md) · [ARC](../runners/README.md)

## Appliqué sur DEV

- Control plane déjà terminé, puis les deux pools mis à niveau par Terraform
  vers 1.36.5-gke.2370002 ; aucun remplacement de cluster ou troisième pool.
- System : un e2-small. Workers : e2-standard-2, minimum 1 et maximum 3.
  Disques 30 Go pd-standard ; CSI inutilisés et NodeLocal désactivés conservés.
- Cloud DNS CLUSTER_SCOPE utilisé par les nouveaux pods des deux pools :
  nameserver 169.254.169.254, résolution kubernetes.default.svc.cluster.local,
  github.com, ghcr.io et HTTPS GitHub/GHCR réussis avant ET après le retrait.
- Kube-dns et son autoscaler : replicas=0. Templates strictement inchangés.
  Les pods de validation temporaires ont été supprimés.
- ARC minRunners=0/maxRunners=3 appliqué ; controller 25m/64Mi et listener
  10m/32Mi prêts sur Small, aucun runner au repos. Deux PodMonitoring à 60s.
- Event Exporter déplacé sur Small et disponible. Son rollout reste bloqué :
  l'ancienne réplique fonctionne, la nouvelle ne trouve pas assez de mémoire.
- Managed Prometheus, kube-state-metrics et logs conservés. Aucun changement
  applicatif, pipeline, IAM/WIF, secret, bucket, réseau ou base de données.

## Capacité réelle et décision

Calcul des requests incluant les sidecars initContainers/restartPolicy=Always
et le pic des init containers ; les pods de test et pods terminés sont exclus.

| Mesure Small | CPU | RAM |
| --- | --- | --- |
| Allocatable | 940m | 1 358,35 MiB |
| Requests permanentes actuelles | 681m | 1 330,13 MiB |
| Marge de requests au repos | 259m | **28,22 MiB** |
| Marge pendant surge Event Exporter (+3m/100Mi) | 256m | **−71,78 MiB** |
| Marge pendant surge controller (+25m/64Mi) | 234m | **−35,78 MiB** |

Deux agents Konnectivity sont actuellement présents sur Small (60 MiB chacun).
L'ancienne projection à un agent donnait déjà −11,78 MiB pour le rollout de
l'Event Exporter ; la mesure actuelle est plus contraignante. Les requests
ne plafonnent pas la consommation réelle. Le redémarrage initial du controller
pendant l'upgrade n'est pas une preuve de stabilité sous charge.

**Small non qualifié, zéro worker non activé.** La protection reste false et
DEV conserve min=1 dans son tfvars, sans override obligatoire. Même si la
consommation instantanée est inférieure aux requests, le scheduler refuse la
réplique supplémentaire. Les tests GitHub antérieurs et le scale-down 2→1
restent acquis ; aucun nouveau test exhaustif ni trois jobs simultanés.

## Optimisations supportées et coût

Le retrait des pods DNS libére **130m CPU / 125 MiB** de requests. Aucun
agent managé n'est redimensionné pour faire passer artificiellement le budget.
La collecte ARC à 60s conserve toutes les métriques et deux cibles avec moitié
moins de scrapes. Le maximum 3 ne réserve pas trois workers au repos ; le
minimum de protection 1 continue en revanche à coûter un worker permanent.

Cloud DNS est un service facturé : estimation précédente 0,60 USD/mois pour
les trois zones DEV, puis requétes selon usage (premier palier 0,40 USD/million).
Les zones sont créées par GKE, sans doublon Terraform.
[Prix DNS](https://cloud.google.com/dns/pricing) · [Modèle de coûts](COSTS-2026-12-04.md).

Aucune réduction supplémentaire supportée ne résout ici le budget tout en
conservant les fonctionnalités : logging DEFAULT est déjà le profil léger,
réservations GKE non réductibles sous leur défaut, VPA GMP susceptible d'ajouter
des composants et d'augmenter des requests. Les nouvelles réservations à partir
de 1.36.6 ne justifient pas de changer le control plane ni de promettre une marge.
[Réservations GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes) é
[Configuration système](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/node-system-config).
Le profil Medium temporaire reste conservé, non sélectionné, jusqu'é qualification.

## Terraform et PROD

Provider kubectl 0.1.14 verrouillé pour ne gérer que replicas et la clé linear.
Il préserve les objets GKE à la destruction (delete.skip=true). La transition
removed/destroy=false conserve la clé ConfigMap déjà protégée, sans effacement
ou import manuel. Les deux Deployments conservent leurs ressources managées.

Plans DEV relus puis appliqués : deux mises à jour de pools, ARC max=3, adoption
limitée des champs DNS ; aucune suppression distante. Les commandes finales
sont natives : init, plan, apply et destroy, sans wrapper ni script ajouté.
Tests ciblés runners modifiés : **5 réussis**, providers mockés ; pas de reprise
des anciennes suites. La qualification DNS repose sur les tests réels ci-dessus.
Plans finaux complets GKE et runners DEV : **aucun changement**, après les apply.

PROD reste absent et intact : aucun apply. Le module commun prépare deux pools,
Small fixe, workers cible 0–3, ARC 0–3, Cloud DNS et disques 30 Go. Le plan réel
échoue sur masterpoulet-prod-vpc absent ; le prérequis foundation et le Secret
ARC restent nécessaires. La précondition de capacité demeure active et les
confirmations DNS PROD attendent sa future validation. Aucun déploiement
PROD complet ou scale-to-zero réel n'est revendiqué.
